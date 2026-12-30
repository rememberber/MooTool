package com.rememberber.mootool.next.compose.domain

import com.sun.jna.platform.win32.*
import com.sun.jna.ptr.IntByReference
import java.nio.file.Path
import java.security.MessageDigest
import java.util.HexFormat
import java.util.UUID

/** Direct, bounded Windows registry reads/writes. No elevation or command-line secrets. */
internal object WindowsEnvironment {
    private const val USER="Environment"
    private const val SYSTEM="SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment"
    private fun key(scope:EnvPersistScope)=if(scope==EnvPersistScope.User) USER else SYSTEM
    private fun hive(scope:EnvPersistScope)=if(scope==EnvPersistScope.User)WinReg.HKEY_CURRENT_USER else WinReg.HKEY_LOCAL_MACHINE
    fun label(scope:EnvPersistScope)=(if(scope==EnvPersistScope.User)"HKCU\\" else "HKLM\\")+key(scope)
    private fun check(code:Int){if(code!=WinError.ERROR_SUCCESS)throw EnvException(if(code==WinError.ERROR_ACCESS_DENIED)EnvErrorCode.PERMISSION else EnvErrorCode.COMMAND_FAILED,"Registry operation failed ($code)")}
    private inline fun <T> withKey(scope:EnvPersistScope,access:Int,block:(WinReg.HKEY)->T):T {
        val ref=WinReg.HKEYByReference()
        check(Advapi32.INSTANCE.RegOpenKeyEx(hive(scope),key(scope),0,access,ref))
        return try{block(ref.value)} finally {Advapi32.INSTANCE.RegCloseKey(ref.value)}
    }
    fun read(scope:EnvPersistScope)=withKey(scope,WinNT.KEY_QUERY_VALUE,::entries)
    internal fun entries(handle:WinReg.HKEY):List<EnvEntry>{
        val rows=mutableListOf<EnvEntry>();var total=0
        for(index in 0..1024){
            val names=CharArray(32768);val length=IntByReference(names.size)
            val data=ByteArray(131072);val size=IntByReference(data.size);val type=IntByReference()
            val rc=Advapi32.INSTANCE.RegEnumValue(handle,index,names,length,null,type,data,size)
            if(rc==WinError.ERROR_NO_MORE_ITEMS)return rows.sortedBy{it.key.lowercase(java.util.Locale.ROOT)}
            check(rc);if(index==1024||size.value<0||size.value>data.size)throw EnvException(EnvErrorCode.UNSUPPORTED,"Registry environment exceeds supported limits")
            total+=size.value;if(total>4*1024*1024)throw EnvException(EnvErrorCode.UNSUPPORTED,"Registry environment exceeds supported limits")
            if(type.value==WinNT.REG_SZ||type.value==WinNT.REG_EXPAND_SZ){
                if(size.value%2!=0)throw EnvException(EnvErrorCode.INVALID_VALUE,"Invalid registry text")
                val value=Charsets.UTF_16LE.newDecoder().decode(java.nio.ByteBuffer.wrap(data,0,size.value)).toString().trimEnd('\u0000')
                if(value.contains('\u0000'))throw EnvException(EnvErrorCode.INVALID_VALUE,"Invalid registry text")
                rows.add(EnvEntry(String(names,0,length.value),value,type.value))
            }
        }
        error("unreachable")
    }
    fun fingerprint(rows:List<EnvEntry>):String{
        val digest=MessageDigest.getInstance("SHA-256")
        for(row in rows.sortedBy{it.key.lowercase(java.util.Locale.ROOT)}){
            for(part in listOf(row.key,row.value,row.registryType.toString())){
                val bytes=part.toByteArray(Charsets.UTF_8);digest.update(java.nio.ByteBuffer.allocate(4).putInt(bytes.size).array());digest.update(bytes)
            }
        }
        return HexFormat.of().formatHex(digest.digest())
    }
    fun write(config:EnvStoreConfig,scope:EnvPersistScope,name:String,value:String?,expected:List<EnvEntry>):Path? =
        withKey(scope,WinNT.KEY_QUERY_VALUE or WinNT.KEY_SET_VALUE){handle->writeHandle(handle,config,scope,name,value,expected)}
    internal fun writeHandle(handle:WinReg.HKEY,config:EnvStoreConfig,scope:EnvPersistScope,name:String,value:String?,expected:List<EnvEntry>):Path? {
            val current=entries(handle)
            if(fingerprint(current)!=fingerprint(expected))throw EnvException(EnvErrorCode.CONFLICT,"Reviewed registry scope changed")
            val existing=current.firstOrNull{it.key.equals(name,true)}
            // Unknown/non-string existing entry must not be overwritten.
            if(existing==null){
                val type=IntByReference();val len=IntByReference()
                val code=Advapi32.INSTANCE.RegQueryValueEx(handle,name,0,type,null as ByteArray?,len)
                if(code!=WinError.ERROR_FILE_NOT_FOUND)throw EnvException(EnvErrorCode.CONFLICT,"Unreviewed registry value")
            }
            if(existing==null&&value==null || existing!=null&&existing.value==value)return null
            val backup=ReviewedLocalFile.backup(config.backupDir,"registry-${scope.name.lowercase()}-${UUID.randomUUID()}.bak",
                // Base64 makes the key/value exact even when they contain whitespace or line breaks.
                "scope=${scope.name}\nkey=${java.util.Base64.getEncoder().encodeToString(name.toByteArray(Charsets.UTF_8))}\ntype=${existing?.registryType?:"absent"}\nvalue=${java.util.Base64.getEncoder().encodeToString(existing?.value.orEmpty().toByteArray(Charsets.UTF_8))}\n")
            if(fingerprint(entries(handle))!=fingerprint(expected))throw EnvException(EnvErrorCode.CONFLICT,"Reviewed registry scope changed")
            if(value==null)check(Advapi32.INSTANCE.RegDeleteValue(handle,existing!!.key))
            else {
                val bytes=(value+"\u0000").toByteArray(Charsets.UTF_16LE)
                check(Advapi32.INSTANCE.RegSetValueEx(handle,existing?.key?:name,0,existing?.registryType?:WinNT.REG_SZ,bytes,bytes.size))
            }
            return backup
        }
}
