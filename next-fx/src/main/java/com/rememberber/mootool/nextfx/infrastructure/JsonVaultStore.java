package com.rememberber.mootool.nextfx.infrastructure;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Objects;

/**
 * Product-local JSON Vault. Files live under {@code data/vaults/json}; Git is out of scope for P2.
 */
public final class JsonVaultStore {

    public static final int MAX_BYTES = 20 * 1024 * 1024;
    public static final int MAX_DEPTH = 16;
    public static final int MAX_ENTRIES = 2000;

    public record Node(String name, String relativePath, boolean directory, Instant modifiedAt, Instant createdAt, List<Node> children) {
        public Node(String name,String relativePath,boolean directory,Instant modifiedAt,List<Node> children){this(name,relativePath,directory,modifiedAt,modifiedAt,children);}
        public Node {
            children = children == null ? List.of() : List.copyOf(children);
        }
    }

    private final Path root;
    private final String extension;
    private final String initialContent;

    public JsonVaultStore(Path root) { this(root,".json","{\n}\n"); }
    private JsonVaultStore(Path root,String extension,String initialContent) {
        this.root = Objects.requireNonNull(root).toAbsolutePath().normalize();this.extension=extension;this.initialContent=initialContent;
    }
    public static JsonVaultStore markdown(Path root){ return new JsonVaultStore(root,".md",""); }

    public Path root() {
        return root;
    }

    public void ensureRoot() {
        try {
            Files.createDirectories(root);
            if(Files.isSymbolicLink(root))throw new IllegalArgumentException("Vault root must not be a symbolic link");
        } catch (IOException exception) {
            throw new IllegalStateException("Unable to create JSON Vault", exception);
        }
    }

    public enum Sort { NAME, MODIFIED, CREATED }
    public List<Node> list(Sort sort){return sorted(list(),sort);}
    public static List<Node> sorted(List<Node> nodes,Sort sort){
        Comparator<Node> byName=Comparator.comparing(n->n.name().toLowerCase(Locale.ROOT));
        Comparator<Node> comparator=Comparator.comparing(Node::directory).reversed().thenComparing(switch(sort){
            case NAME->byName;case MODIFIED->Comparator.comparing(Node::modifiedAt).reversed().thenComparing(byName);case CREATED->Comparator.comparing(Node::createdAt).reversed().thenComparing(byName);
        });
        return nodes.stream().sorted(comparator).map(n->new Node(n.name(),n.relativePath(),n.directory(),n.modifiedAt(),n.createdAt(),sorted(n.children(),sort))).toList();
    }
    public List<Node> list() {
        ensureRoot();
        Counter counter = new Counter();
        return listDirectory(root, "", 0, counter);
    }

    public String read(String relativePath) {
        Path target = resolveExisting(relativePath, true);
        try {
            try(var input=Files.newInputStream(target,java.nio.file.LinkOption.NOFOLLOW_LINKS)){
                byte[] bytes=input.readNBytes(MAX_BYTES+1);
                if(bytes.length>MAX_BYTES)throw new IllegalArgumentException("Vault file exceeds 20 MB limit");
                return StandardCharsets.UTF_8.newDecoder().decode(java.nio.ByteBuffer.wrap(bytes)).toString();
            }
        } catch (IOException exception) {
            throw new IllegalStateException("Unable to read Vault file", exception);
        }
    }

    /** Cheap, no-follow metadata used to trigger external-change checks. */
    public record Stamp(long size,java.nio.file.attribute.FileTime changed,Object identity){}
    public Stamp stamp(String relativePath){
        Path target=resolveExisting(relativePath,true);
        try{var a=Files.readAttributes(target,java.nio.file.attribute.BasicFileAttributes.class,java.nio.file.LinkOption.NOFOLLOW_LINKS);
            if(!a.isRegularFile()||a.isSymbolicLink())throw new IllegalArgumentException("Invalid Vault file");
            return new Stamp(a.size(),a.lastModifiedTime(),a.fileKey());
        }catch(IOException e){throw new IllegalStateException("Unable to inspect Vault file",e);}
    }

    /** Refuse an externally changed/deleted document. Best-effort comparison before atomic write. */
    public synchronized void saveIfUnchanged(String relativePath,String expected,String content){
        if(!Objects.equals(read(relativePath),expected))throw new IllegalStateException("vault.conflict");
        save(relativePath,content);
    }

    public synchronized void save(String relativePath, String content) {
        if (content == null || content.getBytes(StandardCharsets.UTF_8).length > MAX_BYTES) {
            throw new IllegalArgumentException("Invalid Vault file content");
        }
        Path target = resolveInside(relativePath);
        try {
            Files.createDirectories(target.getParent());
            if (Files.exists(target) && Files.isDirectory(target)) {
                throw new IllegalArgumentException("Invalid Vault file");
            }
            if (Files.isSymbolicLink(target)) {
                throw new IllegalArgumentException("Invalid Vault file");
            }
            Path temp = Files.createTempFile(target.getParent(), ".mootool-json-", ".tmp");
            try {
                Files.writeString(temp, content, StandardCharsets.UTF_8);
                try {Files.move(temp,target,java.nio.file.StandardCopyOption.REPLACE_EXISTING,java.nio.file.StandardCopyOption.ATOMIC_MOVE);}
                catch(java.nio.file.AtomicMoveNotSupportedException exception){Files.move(temp,target,java.nio.file.StandardCopyOption.REPLACE_EXISTING);}
            } finally {Files.deleteIfExists(temp);}
        } catch (IOException exception) {
            throw new IllegalStateException("Unable to save Vault file", exception);
        }
    }

    public String createFile(String directory, String name) {
        String fileName = sanitizeName(name, false);
        if(!fileName.toLowerCase(Locale.ROOT).endsWith(extension))fileName+=extension;
        String relative = join(directory, fileName);
        Path target = resolveInside(relative);
        try {
            Files.createDirectories(target.getParent());
            if (Files.exists(target)) {
                throw new IllegalArgumentException("Vault entry already exists");
            }
            Files.writeString(target,initialContent,StandardCharsets.UTF_8,java.nio.file.StandardOpenOption.CREATE_NEW);
            return relative;
        } catch (IOException exception) {
            throw new IllegalStateException("Unable to create Vault file", exception);
        }
    }

    public String createFolder(String directory, String name) {
        ensureRoot();
        String folderName = sanitizeName(name, false);
        String relative = join(directory, folderName);
        Path target = resolveInside(relative);
        try {
            Files.createDirectories(target.getParent() == null ? root : target.getParent());
            Files.createDirectory(target);
            return relative;
        } catch (IOException exception) {
            throw new IllegalStateException("Unable to create Vault folder", exception);
        }
    }

    public synchronized String rename(String relativePath,String newName){
        Path source=resolveExisting(relativePath,false);String name=sanitizeName(newName,false);
        if(Files.isRegularFile(source)&&!name.toLowerCase(Locale.ROOT).endsWith(extension))name+=extension;
        String parent=relativePath.contains("/")?relativePath.substring(0,relativePath.lastIndexOf('/')):"";String dest=join(parent,name);move(relativePath,dest);return dest;
    }
    public synchronized void move(String from,String to){
        Path source=resolveExisting(from,false),dest=resolveInside(to);
        // Vault moves must remain visible in the document tree; never move notes into
        // .git/.assets or turn a supported document into an unlisted file.
        for(Path segment:root.relativize(dest)){if(!sanitizeName(segment.toString(),false).equals(segment.toString()))throw new IllegalArgumentException("Invalid Vault destination");}
        if(Files.isRegularFile(source)&&!dest.getFileName().toString().toLowerCase(Locale.ROOT).endsWith(extension))throw new IllegalArgumentException("Invalid Vault document extension");
        if(source.equals(root)||dest.equals(root)||dest.startsWith(source)||Files.exists(dest))throw new IllegalArgumentException("Vault entry already exists or invalid move");
        try{if(!Files.isDirectory(dest.getParent()))throw new IllegalArgumentException("Destination directory does not exist");Files.move(source,dest);}catch(IOException e){throw new IllegalStateException("Unable to move Vault entry",e);}
    }
    public static String moveDestination(String from,String directory){
        if(from==null||from.isBlank()||directory==null)throw new IllegalArgumentException("Invalid Vault move");
        String leaf=from.substring(from.lastIndexOf('/')+1);
        return join(directory,sanitizeName(leaf,false));
    }
    public synchronized String copyFile(String from,String newName){
        Path source=resolveExisting(from,true);String name=sanitizeName(newName,false);if(!name.toLowerCase(Locale.ROOT).endsWith(extension))name+=extension;
        String parent=from.contains("/")?from.substring(0,from.lastIndexOf('/')):"",relative=join(parent,name);Path dest=resolveInside(relative);
        try{Files.copy(source,dest);return relative;}catch(IOException e){throw new IllegalStateException("Unable to copy Vault file",e);}
    }
    public synchronized String importText(String directory,String name,String content){
        if(content==null||content.getBytes(StandardCharsets.UTF_8).length>MAX_BYTES)throw new IllegalArgumentException("Invalid Vault file content");
        String file=sanitizeName(name,false);if(!file.toLowerCase(Locale.ROOT).endsWith(extension))file+=extension;String relative=join(directory,file);Path dest=resolveInside(relative);
        try{Files.createDirectories(dest.getParent());Files.writeString(dest,content,StandardCharsets.UTF_8,java.nio.file.StandardOpenOption.CREATE_NEW);return relative;}catch(IOException e){throw new IllegalStateException("Unable to import Vault file",e);}
    }

    public void delete(String relativePath) {
        Path target = resolveExisting(relativePath, false);
        if(target.equals(root))throw new IllegalArgumentException("Cannot delete Vault root");
        try {
            if (Files.isDirectory(target)) {
                try (var stream = Files.walk(target)) {
                    stream.sorted(Comparator.reverseOrder()).forEach(path -> {
                        try {
                            Files.deleteIfExists(path);
                        } catch (IOException exception) {
                            throw new IllegalStateException("Unable to delete Vault entry", exception);
                        }
                    });
                }
            } else {
                Files.deleteIfExists(target);
            }
        } catch (IOException exception) {
            throw new IllegalStateException("Unable to delete Vault entry", exception);
        }
    }

    private List<Node> listDirectory(Path directory, String relative, int depth, Counter counter) {
        if (depth > MAX_DEPTH) {
            return List.of();
        }
        List<Node> nodes = new ArrayList<>();
        try (DirectoryStream<Path> stream = Files.newDirectoryStream(directory)) {
            List<Path> entries = new ArrayList<>();
            stream.forEach(entries::add);
            entries.sort(Comparator.comparing(path -> path.getFileName().toString().toLowerCase(Locale.ROOT)));
            for (Path entry : entries) {
                if (counter.count >= MAX_ENTRIES) {
                    break;
                }
                if (Files.isSymbolicLink(entry) || entry.getFileName().toString().startsWith(".")) {
                    continue;
                }
                counter.count++;
                String name = entry.getFileName().toString();
                String childRelative = relative.isEmpty() ? name : relative + "/" + name;
                var attributes=Files.readAttributes(entry,java.nio.file.attribute.BasicFileAttributes.class,java.nio.file.LinkOption.NOFOLLOW_LINKS);
                Instant modified=attributes.lastModifiedTime().toInstant(),created=attributes.creationTime().toInstant();
                if (Files.isDirectory(entry)) {
                    nodes.add(new Node(name, childRelative, true, modified, created, listDirectory(entry, childRelative, depth + 1, counter)));
                } else if(name.toLowerCase(Locale.ROOT).endsWith(extension)) {
                    nodes.add(new Node(name, childRelative, false, modified, created, List.of()));
                }
            }
        } catch (IOException exception) {
            throw new IllegalStateException("Unable to list JSON Vault", exception);
        }
        return List.copyOf(nodes);
    }

    private Path resolveExisting(String relativePath, boolean fileOnly) {
        Path target = resolveInside(relativePath);
        if (!Files.exists(target)) {
            throw new IllegalArgumentException("Vault entry not found");
        }
        if (fileOnly && !Files.isRegularFile(target)) {
            throw new IllegalArgumentException("Invalid Vault file");
        }
        return target;
    }

    Path resolveInside(String relativePath) {
        if (relativePath == null || relativePath.isBlank()) {
            return root;
        }
        if(Files.isSymbolicLink(root))throw new IllegalArgumentException("Vault root must not be a symbolic link");
        Path current = root;
        for (String part : relativePath.replace('\\', '/').split("/")) {
            if (part.isBlank() || ".".equals(part) || "..".equals(part)) {
                throw new IllegalArgumentException("Vault path escapes the library root");
            }
            // Reject an existing symlink at any component, not merely the leaf.
            current = current.resolve(part);
            if(Files.isSymbolicLink(current))throw new IllegalArgumentException("Vault path escapes via symbolic link");
        }
        Path normalized = current.toAbsolutePath().normalize();
        if (!normalized.startsWith(root)) {
            throw new IllegalArgumentException("Vault path escapes the library root");
        }
        return normalized;
    }

    static String sanitizeName(String name, boolean file) {
        if (name == null) {
            throw new IllegalArgumentException("Invalid Vault name");
        }
        String trimmed = name.trim();
        if (trimmed.isEmpty() || trimmed.equals(".") || trimmed.equals("..")
                || trimmed.contains("/") || trimmed.contains("\\") || trimmed.contains("\0") || trimmed.contains(":") || trimmed.startsWith(".") || trimmed.endsWith(".") || trimmed.chars().anyMatch(c->c<32)) {
            throw new IllegalArgumentException("Invalid Vault name");
        }
        if (file && !trimmed.toLowerCase(Locale.ROOT).endsWith(".json")) {
            trimmed = trimmed + ".json";
        }
        return trimmed;
    }

    private static String join(String directory, String name) {
        if (directory == null || directory.isBlank()) {
            return name;
        }
        return directory.replace('\\', '/') + "/" + name;
    }

    private static final class Counter {
        private int count;
    }
}
