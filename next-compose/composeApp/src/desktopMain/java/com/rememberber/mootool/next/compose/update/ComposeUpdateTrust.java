package com.rememberber.mootool.next.compose.update;

import com.rememberber.mootool.next.compose.app.ProductIdentity;
import java.io.*;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.*;
import java.security.spec.X509EncodedKeySpec;
import java.util.*;

/** Independent next-compose OTA signature domain. No shared key or global Latest, and no server-supplied trust root. */
public final class ComposeUpdateTrust {
    public static final String REPOSITORY="rememberber/MooTool", TAG_PREFIX="next-compose-v";
    public static final String MANIFEST="next-compose-update-manifest.txt", SIGNATURE=MANIFEST+".sig";
    public static final String KEY_ID="mootool-next-compose-ota-v1";
    static final byte[] DOMAIN="mootool-next-compose-update-v1\n".getBytes(StandardCharsets.US_ASCII);
    public static final Set<String> PLATFORMS=Set.of("macos-arm64","macos-x64","windows-x64","linux-x64");
    public static final long MAX_ARCHIVE=512L*1024*1024;
    public static final int MAX_MANIFEST=8192, COMPATIBLE_DATA_SCHEMA=1, COMPATIBLE_DATABASE_MIGRATION=2;
    private ComposeUpdateTrust(){}

    public record Asset(String version,String platform,String artifact,long bytes,String sha256,String sha512) {
        public Asset {
            version=stableVersion(version);
            if(!PLATFORMS.contains(platform)||!name(version,platform).equals(artifact)||bytes<=0||bytes>MAX_ARCHIVE||
               !sha256.matches("[0-9a-f]{64}")||!sha512.matches("[0-9a-f]{128}"))throw new IllegalArgumentException("Invalid next-compose asset");
        }
    }
    public record Manifest(String version,String commit,Map<String,Asset> assets) {
        public Manifest { assets=Map.copyOf(assets); }
        public Asset forPlatform(String platform){return Objects.requireNonNull(assets.get(platform),"Unsupported platform");}
    }
    public static String stableVersion(String version){
        if(version==null||!version.matches("(?:0|[1-9][0-9]{0,5})[.](?:0|[1-9][0-9]{0,5})[.](?:0|[1-9][0-9]{0,5})"))
            throw new IllegalArgumentException("Invalid stable version");
        return version;
    }
    public static int compare(String first,String second){
        String[] a=stableVersion(first).split("[.]"),b=stableVersion(second).split("[.]");
        for(int i=0;i<3;i++){int c=Integer.compare(Integer.parseInt(a[i]),Integer.parseInt(b[i]));if(c!=0)return c;}return 0;
    }
    public static String platform(String os,String arch){
        boolean arm=Set.of("aarch64","arm64").contains(arch.toLowerCase(Locale.ROOT));
        boolean x64=Set.of("amd64","x86_64").contains(arch.toLowerCase(Locale.ROOT));
        os=os.toLowerCase(Locale.ROOT);
        if(os.contains("mac")&&arm)return "macos-arm64";
        if(os.contains("mac")&&x64)return "macos-x64";
        if(os.contains("windows")&&x64)return "windows-x64";
        if(os.contains("linux")&&x64)return "linux-x64";
        throw new IllegalArgumentException("Unsupported update platform");
    }
    public static String currentPlatform(){return platform(System.getProperty("os.name",""),System.getProperty("os.arch",""));}
    public static String tag(String version){return TAG_PREFIX+stableVersion(version);}
    public static String name(String version,String platform){
        if(!PLATFORMS.contains(platform))throw new IllegalArgumentException("Unknown platform");
        return "MooTool-Next-Compose-"+stableVersion(version)+"-"+platform+"-update.zip";
    }
    public static URI releasePage(String version){return URI.create("https://github.com/"+REPOSITORY+"/releases/tag/"+tag(version));}
    public static URI manifestURL(String version,boolean signature){return URI.create("https://github.com/"+REPOSITORY+"/releases/download/"+tag(version)+"/"+(signature?SIGNATURE:MANIFEST));}
    public static URI assetURL(Asset asset){return URI.create("https://github.com/"+REPOSITORY+"/releases/download/"+tag(asset.version())+"/"+asset.artifact());}
    public static boolean allowedDownload(URI uri){
        return uri!=null&&"https".equalsIgnoreCase(uri.getScheme())&&uri.getUserInfo()==null&&uri.getFragment()==null&&
            (uri.getPort()==-1||uri.getPort()==443)&&uri.getHost()!=null&&Set.of("github.com","release-assets.githubusercontent.com","objects.githubusercontent.com","github-releases.githubusercontent.com").contains(uri.getHost().toLowerCase(Locale.ROOT));
    }
    /** Missing production key deliberately disables automatic downloads in development candidates. */
    public static PublicKey pinnedKey() throws GeneralSecurityException {
        try(InputStream in=ComposeUpdateTrust.class.getResourceAsStream("/next-compose-update-public-key.txt")){
            if(in==null)throw new GeneralSecurityException("Independent next-compose trust root not provisioned");
            byte[] bytes=in.readNBytes(257);if(bytes.length>256)throw new GeneralSecurityException("Invalid key size");
            return KeyFactory.getInstance("Ed25519").generatePublic(new X509EncodedKeySpec(Base64.getDecoder().decode(new String(bytes,StandardCharsets.US_ASCII).trim())));
        }catch(IOException|IllegalArgumentException e){throw new GeneralSecurityException("Invalid independent next-compose trust root",e);}
    }
    public static boolean trustConfigured(){try{pinnedKey();return true;}catch(GeneralSecurityException e){return false;}}
    /** Signature verified before decoding. Canonical ASCII LF, exact repository/product/tag/key, four unique platform rows. */
    public static Manifest verify(byte[] body,byte[] signature,String expected,String current,String acceptedFloor,PublicKey key) throws IOException,GeneralSecurityException {
        if(body==null||signature==null||body.length>MAX_MANIFEST||signature.length!=64)throw new IOException("Invalid manifest size");
        String version=stableVersion(expected);
        if(compare(version,current)<=0||compare(version,acceptedFloor)<0)throw new IOException("Downgrade or replay refused");
        Signature verifier=Signature.getInstance("Ed25519");verifier.initVerify(key);verifier.update(DOMAIN);verifier.update(body);
        if(!verifier.verify(signature))throw new SignatureException("Invalid next-compose signature");
        for(byte b:body){if((b&255)>127||((b&255)<32&&b!='\n'&&b!='\t'))throw new IOException("Noncanonical manifest");}
        String[] lines=new String(body,StandardCharsets.US_ASCII).split("\n",-1);
        if(lines.length!=12||!lines[0].equals("repository="+REPOSITORY)||!lines[1].equals("product="+ProductIdentity.PRODUCT_ID)||
           !lines[2].equals("tag="+tag(version))||!lines[3].matches("commit=[0-9a-f]{40}")||!lines[4].equals("keyId="+KEY_ID)||!lines[5].equals("dataSchema="+COMPATIBLE_DATA_SCHEMA)||!lines[6].equals("databaseMigration="+COMPATIBLE_DATABASE_MIGRATION)||!lines[11].isEmpty())throw new IOException("Wrong next-compose manifest identity");
        Map<String,Asset> assets=new TreeMap<>();
        for(int i=7;i<11;i++){
            var parts=lines[i].split("\t",-1);
            if(parts.length!=5||!parts[2].matches("[1-9][0-9]{0,9}"))throw new IOException("Invalid asset metadata");
            try{
                Asset asset=new Asset(version,parts[0],parts[1],Long.parseLong(parts[2]),parts[3],parts[4]);
                if(assets.put(asset.platform(),asset)!=null)throw new IOException("Duplicate asset platform");
            }catch(IllegalArgumentException e){throw new IOException("Invalid asset metadata",e);}
        }
        if(!assets.keySet().equals(PLATFORMS))throw new IOException("Incomplete platform set");
        return new Manifest(version,lines[3].substring(7),assets);
    }
    public static void validateFile(Path file,Asset asset) throws IOException,GeneralSecurityException {
        if(!Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS)||Files.size(file)!=asset.bytes())throw new IOException("Wrong archive size or type");
        MessageDigest sha256=MessageDigest.getInstance("SHA-256"),sha512=MessageDigest.getInstance("SHA-512");
        long size=0;
        try(InputStream in=Files.newInputStream(file,LinkOption.NOFOLLOW_LINKS)){
            byte[] buffer=new byte[64*1024];int count;
            while((count=in.read(buffer))!=-1){
                if(Thread.currentThread().isInterrupted())throw new InterruptedIOException("Update verification canceled");
                size+=count;if(size>asset.bytes())throw new IOException("Oversize archive");
                sha256.update(buffer,0,count);sha512.update(buffer,0,count);
            }
        }
        var hex=HexFormat.of();
        if(size!=asset.bytes()||!hex.formatHex(sha256.digest()).equals(asset.sha256())||!hex.formatHex(sha512.digest()).equals(asset.sha512()))throw new IOException("Update archive digest mismatch");
    }
}
