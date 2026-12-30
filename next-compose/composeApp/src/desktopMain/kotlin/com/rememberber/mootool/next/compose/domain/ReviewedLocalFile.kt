package com.rememberber.mootool.next.compose.domain

import com.rememberber.mootool.next.compose.storage.DirectoryIdentity
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.nio.file.*
import java.nio.file.attribute.*
import java.security.MessageDigest
import java.util.HexFormat

/** Bounded exact local file snapshot; private backups and same-directory atomic replacement.
 * No elevated fallback. The last check narrows external-writer races but cannot lock unrelated processes. */
internal object ReviewedLocalFile {
    class Conflict : IOException("Reviewed file changed")
    data class Snapshot(val path: Path, val parent: DirectoryIdentity, val exists: Boolean, val text: String, val fingerprint: String)
    private val noFollow = LinkOption.NOFOLLOW_LINKS
    private val privateMode = PosixFilePermissions.fromString("rw-------")

    fun read(path: Path, max: Int): Snapshot {
        val absolute=path.toAbsolutePath().normalize()
        val parent=DirectoryIdentity.read(absolute.parent.toRealPath())
        val actual=parent.realPath.resolve(absolute.fileName)
        val exists=Files.exists(actual,noFollow)
        var fileMetadata=""
        val bytes=if(exists) {
            val before=Files.readAttributes(actual,BasicFileAttributes::class.java,noFollow)
            if(!before.isRegularFile || before.isSymbolicLink || before.size()>max) throw IOException("Invalid or oversized local file")
            fileMetadata=before.fileKey().toString()+"|"+before.lastModifiedTime()+"|"+before.creationTime()
            val data=Files.newInputStream(actual,noFollow).use{it.readNBytes(max+1)}
            val after=Files.readAttributes(actual,BasicFileAttributes::class.java,noFollow)
            if(data.size>max || before.size()!=data.size.toLong() || before.size()!=after.size() ||
                before.lastModifiedTime()!=after.lastModifiedTime() || before.fileKey()!=after.fileKey() || !after.isRegularFile) throw Conflict()
            data
        } else ByteArray(0)
        if(DirectoryIdentity.read(absolute.parent.toRealPath())!=parent)throw Conflict()
        val text=Charsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString()
        val digest=MessageDigest.getInstance("SHA-256");digest.update(if(exists)1.toByte() else 0.toByte());digest.update(parent.fileId.toString().toByteArray(Charsets.UTF_8));digest.update(actual.toString().toByteArray(Charsets.UTF_8));digest.update(fileMetadata.toByteArray(Charsets.UTF_8));digest.update(bytes)
        return Snapshot(actual,parent,exists,text,HexFormat.of().formatHex(digest.digest()))
    }

    fun backup(dir: Path, name: String, text: String): Path {
        Files.createDirectories(dir)
        if(Files.isSymbolicLink(dir))throw IOException("Linked backup directory")
        val identity=DirectoryIdentity.read(dir.toRealPath())
        val dest=identity.realPath.resolve(name)
        val posix=Files.getFileStore(identity.realPath).supportsFileAttributeView("posix")
        if(posix)Files.createFile(dest,PosixFilePermissions.asFileAttribute(privateMode)) else Files.createFile(dest)
        try{
            Files.writeString(dest,text,Charsets.UTF_8,StandardOpenOption.WRITE,noFollow)
            FileChannel.open(dest,StandardOpenOption.WRITE,noFollow).use{it.force(true)}
            if(DirectoryIdentity.read(dir.toRealPath())!=identity)throw Conflict()
            return dest
        }catch(e:Exception){if(DirectoryIdentity.read(identity.realPath)==identity)Files.deleteIfExists(dest);throw e}
    }

    fun publishNewBytes(path:Path,bytes:ByteArray,max:Int){
        if(bytes.size>max)throw IOException("Export too large")
        val absolute=path.toAbsolutePath().normalize()
        val parent=DirectoryIdentity.read(absolute.parent.toRealPath())
        val dest=parent.realPath.resolve(absolute.fileName)
        if(Files.exists(dest,noFollow))throw FileAlreadyExistsException(dest.toString())
        val posix=Files.getFileStore(parent.realPath).supportsFileAttributeView("posix")
        val scratch=if(posix)Files.createTempFile(parent.realPath,".mootool-export-",".tmp",PosixFilePermissions.asFileAttribute(privateMode)) else Files.createTempFile(parent.realPath,".mootool-export-",".tmp")
        try{
            Files.write(scratch,bytes,StandardOpenOption.WRITE,noFollow);FileChannel.open(scratch,StandardOpenOption.WRITE,noFollow).use{it.force(true)}
            if(DirectoryIdentity.read(absolute.parent.toRealPath())!=parent)throw Conflict()
            Files.createLink(dest,scratch)
        }finally{if(DirectoryIdentity.read(parent.realPath)==parent)Files.deleteIfExists(scratch)}
    }

    fun replace(path: Path, expected: Snapshot, text: String, max: Int, ownerOnly: Boolean) {
        val bytes=text.toByteArray(Charsets.UTF_8)
        if(bytes.size>max)throw IOException("Replacement too large")
        val current=read(path,max)
        if(current!=expected)throw Conflict()
        val dest=current.path
        if(!Files.isWritable(dest.parent) || current.exists && (!Files.isWritable(dest) ||
            (!Files.getFileStore(dest.parent).supportsFileAttributeView("posix")&&Files.getFileAttributeView(dest,DosFileAttributeView::class.java,noFollow)?.readAttributes()?.isReadOnly==true)))throw AccessDeniedException(dest.toString())
        val posix=Files.getFileStore(dest.parent).supportsFileAttributeView("posix")
        val scratch=if(posix) Files.createTempFile(dest.parent,".mootool-review-",".tmp",PosixFilePermissions.asFileAttribute(privateMode))
            else Files.createTempFile(dest.parent,".mootool-review-",".tmp")
        try{
            Files.write(scratch,bytes,StandardOpenOption.WRITE,noFollow)
            FileChannel.open(scratch,StandardOpenOption.WRITE,noFollow).use{it.force(true)}
            if(current.exists && posix){
                val permissions=Files.readAttributes(dest,PosixFileAttributes::class.java,noFollow)
                val view=Files.getFileAttributeView(scratch,PosixFileAttributeView::class.java,noFollow)
                if(view.readAttributes().owner()!=permissions.owner())view.setOwner(permissions.owner());if(view.readAttributes().group()!=permissions.group())view.setGroup(permissions.group());view.setPermissions(if(ownerOnly)privateMode else permissions.permissions())
            }else if(current.exists){
                val original=Files.getFileAttributeView(dest,AclFileAttributeView::class.java,noFollow)?:throw IOException("Cannot preserve file ACL")
                val target=Files.getFileAttributeView(scratch,AclFileAttributeView::class.java,noFollow)?:throw IOException("Cannot preserve file ACL")
                if(target.owner!=original.owner)target.owner=original.owner; if(target.acl!=original.acl)target.acl=original.acl
            }
            if(read(path,max)!=expected)throw Conflict()
            if(current.exists)Files.move(scratch,dest,StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING)
            else {
                // Publishing a new path must never replace a concurrent creation.
                Files.createLink(dest,scratch)
            }
        } finally {
            if(DirectoryIdentity.read(dest.parent)==expected.parent)Files.deleteIfExists(scratch)
        }
    }
}
