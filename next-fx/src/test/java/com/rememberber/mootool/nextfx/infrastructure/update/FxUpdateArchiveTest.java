package com.rememberber.mootool.nextfx.infrastructure.update;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.MessageDigest;
import java.io.IOException;
import java.util.HexFormat;
import java.util.zip.*;
import static org.assertj.core.api.Assertions.*;

class FxUpdateArchiveTest {
    @TempDir Path temp;
    private static final String HEADER="product=next-fx\nversion=1.1.0\nplatform=macos-arm64\ndataSchema=4\n";
    private static String row(String path,byte[] b)throws Exception{return path+"\t"+b.length+"\t"+HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(b))+"\t644\n";}
    private static byte[] b(String text){return text.getBytes(StandardCharsets.US_ASCII);}
    @Test void rejectsAliasesTraversalReservedNamesAndOversize()throws Exception{
        byte[] data={1,2,3};
        for(String path:new String[]{"../evil","/abs","C:/evil","a\\b","a/../b","AUX.txt","x. ","x//y"})
            assertThatThrownBy(()->FxUpdateArchive.manifest(b(HEADER+row(path,data)),"1.1.0","macos-arm64")).isInstanceOf(IOException.class);
        assertThatThrownBy(()->FxUpdateArchive.manifest(b(HEADER+row("A/x",data)+row("a/y",data)),"1.1.0","macos-arm64")).isInstanceOf(IOException.class);
        assertThatThrownBy(()->FxUpdateArchive.manifest(b(HEADER+row("a",data)+row("a/x",data)),"1.1.0","macos-arm64")).isInstanceOf(IOException.class);
        assertThatThrownBy(()->FxUpdateArchive.manifest(b(HEADER+"huge\t9999999999\t"+"0".repeat(64)+"\t644\n"),"1.1.0","macos-arm64")).isInstanceOf(IOException.class);
    }
    private Path zip(String name,String inner,String path,byte[] data)throws Exception{
        Path p=temp.resolve(name);
        try(ZipOutputStream out=new ZipOutputStream(Files.newOutputStream(p,StandardOpenOption.CREATE_NEW))){
            out.putNextEntry(new ZipEntry("package.tsv"));out.write(b(inner));out.closeEntry();
            out.putNextEntry(new ZipEntry(path));out.write(data);out.closeEntry();
        }return p;
    }
    @Test void digestFailureAndInvalidIdentityNeverLeavePartialTree()throws Exception{
        Path real=temp.toRealPath(),target=real.resolve("staged.app");
        Path invalid=zip("bad.zip",HEADER+row("a",b("old")),"files/a",b("new"));
        assertThatThrownBy(()->FxUpdateArchive.extract(invalid,target,"1.1.0","macos-arm64")).isInstanceOf(IOException.class);
        assertThat(target).doesNotExist();
        Path foreign=zip("foreign.zip",HEADER+row("a",b("ok")),"files/a",b("ok"));
        assertThatThrownBy(()->FxUpdateArchive.extract(foreign,target,"1.1.0","macos-arm64")).isInstanceOf(IOException.class);
        assertThat(target).doesNotExist();
        Path existing=Files.createDirectory(target);Files.writeString(existing.resolve("keep"),"existing");
        assertThatThrownBy(()->FxUpdateArchive.extract(foreign,target,"1.1.0","macos-arm64")).isInstanceOf(IOException.class);
        assertThat(Files.readString(existing.resolve("keep"))).isEqualTo("existing");
    }
}
