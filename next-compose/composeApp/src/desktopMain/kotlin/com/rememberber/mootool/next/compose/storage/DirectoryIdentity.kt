package com.rememberber.mootool.next.compose.storage

import com.rememberber.mootool.next.compose.domain.ImageException
import com.sun.jna.Platform
import com.sun.jna.platform.win32.Kernel32
import com.sun.jna.platform.win32.WinBase
import com.sun.jna.platform.win32.WinDef.DWORD
import com.sun.jna.platform.win32.WinNT
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.nio.file.attribute.BasicFileAttributes

/** A stable directory identity, never a timestamp or path-only substitute.
 * Windows NIO metadata may return a null fileKey (even on NTFS); an actual
 * opened-directory handle gives a 128-bit file id and volume serial instead.
 */
internal data class DirectoryIdentity(val realPath: Path, val fileId: Any) {
    companion object {
        fun read(path: Path): DirectoryIdentity {
            val attributes = Files.readAttributes(path, BasicFileAttributes::class.java, LinkOption.NOFOLLOW_LINKS)
            if (!attributes.isDirectory || attributes.isSymbolicLink) invalid()
            val real = path.toRealPath()
            val key = if (Platform.isWindows()) windowsIdentity(path.toAbsolutePath().normalize())
                else attributes.fileKey() ?: unavailable()
            return DirectoryIdentity(real, key)
        }

        private data class WindowsFileId(val volume: Long, val id: List<Int>)

        private fun windowsIdentity(path: Path): WindowsFileId {
            val kernel = Kernel32.INSTANCE
            val handle = kernel.CreateFile(
                path.toString(),
                WinNT.FILE_READ_ATTRIBUTES,
                WinNT.FILE_SHARE_READ or WinNT.FILE_SHARE_WRITE or WinNT.FILE_SHARE_DELETE,
                null, WinNT.OPEN_EXISTING,
                WinNT.FILE_FLAG_BACKUP_SEMANTICS or WinNT.FILE_FLAG_OPEN_REPARSE_POINT,
                null
            )
            if (handle == null || handle == WinBase.INVALID_HANDLE_VALUE) unavailable()
            try {
                val tag = WinBase.FILE_ATTRIBUTE_TAG_INFO()
                if (!kernel.GetFileInformationByHandleEx(handle, WinBase.FileAttributeTagInfo, tag.pointer, DWORD(tag.size().toLong()))) unavailable()
                tag.read()
                if (tag.FileAttributes and WinNT.FILE_ATTRIBUTE_DIRECTORY == 0 ||
                    tag.FileAttributes and WinNT.FILE_ATTRIBUTE_REPARSE_POINT != 0) invalid()
                val info = WinBase.FILE_ID_INFO()
                if (!kernel.GetFileInformationByHandleEx(handle, WinBase.FileIdInfo, info.pointer, DWORD(info.size().toLong()))) unavailable()
                info.read()
                val id = info.FileId.Identifier.map { it.toInt() }
                if (id.size != 16 || id.all { it == 0 }) unavailable()
                return WindowsFileId(info.VolumeSerialNumber, id)
            } finally {
                kernel.CloseHandle(handle)
            }
        }

        private fun invalid(): Nothing = throw ImageException("invalid-name", "Invalid image library directory")
        private fun unavailable(): Nothing = throw ImageException("directory-identity", "Image library directory identity cannot be verified")
    }
}
