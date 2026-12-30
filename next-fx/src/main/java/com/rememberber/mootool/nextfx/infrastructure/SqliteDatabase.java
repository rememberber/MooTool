package com.rememberber.mootool.nextfx.infrastructure;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.rememberber.mootool.nextfx.app.ProductIdentity;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.nio.file.LinkOption;
import java.nio.channels.FileChannel;
import java.nio.channels.FileLock;
import java.nio.channels.OverlappingFileLockException;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

/**
 * Single-writer SQLite store for this product. Tests inject {@link AppPaths}.
 */
public final class SqliteDatabase implements AutoCloseable {

    public static final int SCHEMA_VERSION = 4;
    /** Distinguish concurrent ownership from database corruption or other startup errors. */
    public static final class ProfileAlreadyInUse extends IllegalStateException {
        public ProfileAlreadyInUse() { super("This MooTool FX profile is already in use"); }
    }
    private final AppPaths paths;
    private final BlockingQueue<WriteTask<?>> writes = new ArrayBlockingQueue<>(256);
    private final Thread writer;
    private volatile boolean running = true;
    private Connection connection;
    private final Object connectionGuard = new Object();
    private FileChannel lockChannel;
    private FileLock instanceLock;

    public SqliteDatabase(AppPaths paths) {
        this.paths = Objects.requireNonNull(paths);
        this.writer = Thread.ofVirtual().name("mootool-fx-sqlite").unstarted(this::writeLoop);
    }

    public synchronized void open() {
        if (connection != null || !running) throw new IllegalStateException("Database is not available for opening");
        try {
            validateProductMarker();
            Files.createDirectories(paths.dataRoot());
            Files.createDirectories(paths.configRoot());
            Files.createDirectories(paths.stateRoot());
            // Stable lock file is never unlinked, including on failure. A second process
            // must lock the same inode and cannot access settings or database concurrently.
            lockChannel = FileChannel.open(paths.lockFile(), StandardOpenOption.CREATE,
                    StandardOpenOption.WRITE, LinkOption.NOFOLLOW_LINKS);
            try {
                instanceLock = lockChannel.tryLock();
            } catch (OverlappingFileLockException alreadyOpen) {
                throw new ProfileAlreadyInUse();
            }
            if (instanceLock == null) throw new ProfileAlreadyInUse();
            validateProductMarker();
            connection = DriverManager.getConnection("jdbc:sqlite:" + paths.databaseFile());
            validateExistingSchema();
            try (Statement statement = connection.createStatement()) {
                statement.execute("PRAGMA foreign_keys = ON");
                statement.execute("PRAGMA journal_mode = WAL");
                statement.execute("PRAGMA busy_timeout = 5000");
            }
            migrate();
            writeProductMarker();
            writer.start();
        } catch (SQLException | IOException | RuntimeException exception) {
            closeConnectionAndLock();
            if (exception instanceof IllegalStateException state) throw state;
            throw new IllegalStateException("Unable to open SQLite database", exception);
        }
    }

    public Connection connection() {
        return connection;
    }

    public <T> T read(SqlWork<T> work) {
        synchronized (connectionGuard) {
            if (!running || connection == null) throw new IllegalStateException("Database is closed");
            try {
                return work.run(connection);
            } catch (SQLException exception) {
                throw new IllegalStateException(exception);
            }
        }
    }

    public synchronized <T> CompletableFuture<T> write(SqlWork<T> work) {
        WriteTask<T> task = new WriteTask<>(work);
        if (!running || connection == null) {
            task.future.completeExceptionally(new IllegalStateException("Database is closed"));
        } else if (!writes.offer(task)) {
            task.future.completeExceptionally(new IllegalStateException("SQLite write queue is full"));
        }
        return task.future;
    }

    public void writeNow(SqlWork<Void> work) {
        try {
            write(work).get(15, TimeUnit.SECONDS);
        } catch (Exception exception) {
            throw new IllegalStateException(exception);
        }
    }


    /** Queued online SQLite snapshot: accepted writes ahead of this request are visible.
     *  Caller provides a fresh private destination. Never copy a live WAL database. */
    public CompletableFuture<Void> backupSnapshot(Path destination) {
        return write(c -> {
            if (!destination.isAbsolute() || Files.exists(destination, LinkOption.NOFOLLOW_LINKS))
                throw new SQLException("Snapshot destination already exists");
            try (var statement=c.prepareStatement("VACUUM INTO ?")) {
                statement.setString(1,destination.toString());statement.execute();
            }
            return null;
        });
    }

    private void migrate() throws SQLException {
        try (Statement statement = connection.createStatement()) {
            statement.execute("""
                    CREATE TABLE IF NOT EXISTS schema_version (
                      version INTEGER PRIMARY KEY,
                      applied_at TEXT NOT NULL
                    )
                    """);
            statement.execute("""
                    CREATE TABLE IF NOT EXISTS window_state (
                      id TEXT PRIMARY KEY,
                      payload TEXT NOT NULL,
                      updated_at TEXT NOT NULL
                    )
                    """);
            statement.execute("""
                    CREATE TABLE IF NOT EXISTS history_entry (
                      id INTEGER PRIMARY KEY AUTOINCREMENT,
                      tool_id TEXT NOT NULL,
                      summary TEXT NOT NULL,
                      input_text TEXT NOT NULL,
                      output_text TEXT NOT NULL,
                      extra_data TEXT NOT NULL DEFAULT '',
                      created_at TEXT NOT NULL
                    )
                    """);
            statement.execute("""
                    CREATE TABLE IF NOT EXISTS tool_draft (
                      tool_id TEXT PRIMARY KEY,
                      payload TEXT NOT NULL,
                      updated_at TEXT NOT NULL
                    )
                    """);
            statement.execute("""
                    CREATE TABLE IF NOT EXISTS favorite_entry (
                      id INTEGER PRIMARY KEY AUTOINCREMENT,
                      kind TEXT NOT NULL,
                      name TEXT NOT NULL,
                      value TEXT NOT NULL,
                      created_at TEXT NOT NULL
                    )
                    """);
        }
        int current = read(connection -> {
            try (Statement statement = connection.createStatement();
                 ResultSet result = statement.executeQuery("SELECT COALESCE(MAX(version), 0) FROM schema_version")) {
                return result.next() ? result.getInt(1) : 0;
            }
        });
        if (current < 3 && !hasColumn("history_entry", "extra_data")) {
            try (Statement statement = connection.createStatement()) {
                statement.execute("ALTER TABLE history_entry ADD COLUMN extra_data TEXT NOT NULL DEFAULT ''");
            }
        }
        if (current < SCHEMA_VERSION) {
            try (PreparedStatement statement = connection.prepareStatement(
                    "INSERT INTO schema_version(version, applied_at) VALUES (?, ?)")) {
                statement.setInt(1, SCHEMA_VERSION);
                statement.setString(2, Instant.now().toString());
                statement.executeUpdate();
            }
        }
    }

    private boolean hasColumn(String table, String column) throws SQLException {
        try (Statement statement = connection.createStatement();
             ResultSet result = statement.executeQuery("PRAGMA table_info(" + table + ")")) {
            while (result.next()) {
                if (column.equalsIgnoreCase(result.getString("name"))) {
                    return true;
                }
            }
        }
        return false;
    }

    private void validateExistingSchema() throws SQLException {
        try (Statement st = connection.createStatement();
             ResultSet table = st.executeQuery("SELECT name FROM sqlite_master WHERE type='table' AND name='schema_version'")) {
            if (!table.next()) return;
        }
        try (Statement st = connection.createStatement();
             ResultSet row = st.executeQuery("SELECT COALESCE(MAX(version),0) FROM schema_version")) {
            if (row.next() && row.getInt(1) > SCHEMA_VERSION) {
                throw new IllegalStateException("Data root has a newer, unsupported schema");
            }
        }
    }

    private void validateProductMarker() throws IOException {
        Path marker = paths.productMarker();
        if (!Files.exists(marker, LinkOption.NOFOLLOW_LINKS)) return;
        if (!Files.isRegularFile(marker, LinkOption.NOFOLLOW_LINKS) || Files.size(marker) > 4096) {
            throw new IllegalStateException("Invalid product marker");
        }
        var node = new ObjectMapper().readTree(Files.readString(marker));
        if (node == null || !ProductIdentity.PRODUCT_ID.equals(node.path("productId").asText(""))) {
            throw new IllegalStateException("Data root belongs to another product: " + marker);
        }
        if (!paths.identity().profile().name().equalsIgnoreCase(node.path("profile").asText(""))) {
            throw new IllegalStateException("Data root belongs to another profile");
        }
        if (!node.path("schema").isIntegralNumber() || node.path("schema").asInt() < 1 ||
                node.path("schema").asInt() > SCHEMA_VERSION) {
            throw new IllegalStateException("Data root has an unsupported schema");
        }
    }

    private void writeProductMarker() throws IOException {
        validateProductMarker();
        ObjectMapper mapper = new ObjectMapper();
        ObjectNode node = mapper.createObjectNode();
        node.put("productId", ProductIdentity.PRODUCT_ID);
        node.put("schema", SCHEMA_VERSION);
        node.put("profile", paths.identity().profile().name().toLowerCase(java.util.Locale.ROOT));
        node.put("appVersion", paths.identity().version());
        Path marker = paths.productMarker();
        Path scratch = Files.createTempFile(paths.dataRoot(), ".product-", ".tmp");
        try {
            Files.writeString(scratch, mapper.writerWithDefaultPrettyPrinter().writeValueAsString(node));
            Files.move(scratch, marker, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } finally {
            Files.deleteIfExists(scratch);
        }
    }

    private void writeLoop() {
        while (running || !writes.isEmpty()) {
            try {
                WriteTask<?> task = writes.poll(100, TimeUnit.MILLISECONDS);
                if (task == null) {
                    continue;
                }
                synchronized (connectionGuard) {
                    task.run(connection);
                }
            } catch (InterruptedException exception) {
                Thread.currentThread().interrupt();
                return;
            }
        }
    }

    @Override
    public void close() {
        synchronized (this) {
            running = false;
        }
        // Drain already accepted writes; never interrupt before the queue is empty.
        try {
            writer.join(10_000);
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Interrupted while draining SQLite writes", exception);
        }
        if (writer.isAlive()) {
            // Keep the connection and lock rather than silently losing writes or allowing
            // a second process to use the database while the worker remains active.
            throw new IllegalStateException("Timed out draining SQLite writes");
        }
        synchronized (connectionGuard) {
            closeConnectionAndLock();
        }
    }

    private void closeConnectionAndLock() {
        if (connection != null) {
            try { connection.close(); } catch (SQLException ignored) { }
            connection = null;
        }
        if (instanceLock != null) {
            try { instanceLock.release(); } catch (IOException ignored) { }
            instanceLock = null;
        }
        if (lockChannel != null) {
            try { lockChannel.close(); } catch (IOException ignored) { }
            lockChannel = null;
        }
    }

    public WindowStateStore windowState() {
        return new WindowStateStore(this);
    }

    public HistoryStore history() {
        return new HistoryStore(this);
    }

    public DraftStore drafts() {
        return new DraftStore(this);
    }

    public FavoriteStore favorites() {
        return new FavoriteStore(this);
    }

    @FunctionalInterface
    public interface SqlWork<T> {
        T run(Connection connection) throws SQLException;
    }

    private static final class WriteTask<T> {
        private final SqlWork<T> work;
        private final CompletableFuture<T> future = new CompletableFuture<>();

        private WriteTask(SqlWork<T> work) {
            this.work = work;
        }

        private void run(Connection connection) {
            try {
                future.complete(work.run(connection));
            } catch (Exception exception) {
                future.completeExceptionally(exception);
            }
        }
    }

    public static final class WindowStateStore {
        private final SqliteDatabase database;

        private WindowStateStore(SqliteDatabase database) {
            this.database = database;
        }

        public void save(String id, String payload) {
            database.writeNow(connection -> {
                try (PreparedStatement statement = connection.prepareStatement("""
                        INSERT INTO window_state(id, payload, updated_at) VALUES (?, ?, ?)
                        ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at
                        """)) {
                    statement.setString(1, id);
                    statement.setString(2, payload);
                    statement.setString(3, Instant.now().toString());
                    statement.executeUpdate();
                }
                return null;
            });
        }

        public String load(String id) {
            return database.read(connection -> {
                try (PreparedStatement statement = connection.prepareStatement(
                        "SELECT payload FROM window_state WHERE id = ?")) {
                    statement.setString(1, id);
                    try (ResultSet result = statement.executeQuery()) {
                        return result.next() ? result.getString(1) : null;
                    }
                }
            });
        }
    }

    public RecordManagement records(){return new RecordManagement(this);}
    public enum RecordKind { HISTORY,FAVORITE }
    public record RecordRef(RecordKind kind,String scope,long id,String createdAt,long characters){}
    public record RecordDetail(String title,String input,String output,String extra){}
    /** Local management queries default to metadata only. The exact row is fetched on explicit user action. */
    public static final class RecordManagement {
        private final SqliteDatabase db;
        RecordManagement(SqliteDatabase db){this.db=db;}
        public List<RecordRef> list(RecordKind kind,String scope){
            requireScope(scope);String table=kind==RecordKind.HISTORY?"history_entry":"favorite_entry";
            String column=kind==RecordKind.HISTORY?"tool_id":"kind";
            String amount=kind==RecordKind.HISTORY?"length(summary)+length(input_text)+length(output_text)+length(extra_data)":"length(name)+length(value)";
            return db.read(c->{var rows=new ArrayList<RecordRef>();try(var st=c.prepareStatement("SELECT id,created_at,"+amount+" FROM "+table+" WHERE "+column+"=? ORDER BY id DESC LIMIT 200")){
                st.setString(1,scope);try(var rs=st.executeQuery()){while(rs.next())rows.add(new RecordRef(kind,scope,rs.getLong(1),rs.getString(2),rs.getLong(3)));}}
                return List.copyOf(rows);});
        }
        public RecordDetail detail(RecordRef ref){
            requireScope(ref.scope());boolean history=ref.kind()==RecordKind.HISTORY;
            String columns=history?"substr(summary,1,256001),substr(input_text,1,256001),substr(output_text,1,256001),substr(extra_data,1,256001)":"substr(name,1,256001),substr(value,1,256001),'',''";
            return db.read(c->{try(var st=c.prepareStatement("SELECT "+columns+" FROM "+(history?"history_entry WHERE tool_id":"favorite_entry WHERE kind")+"=? AND id=? AND created_at=?")){
                st.setString(1,ref.scope());st.setLong(2,ref.id());st.setString(3,ref.createdAt());try(var rs=st.executeQuery()){
                    if(!rs.next())return null;return new RecordDetail(bounded(rs.getString(1)),bounded(rs.getString(2)),bounded(rs.getString(3)),bounded(rs.getString(4)));
                }}
            });
        }
        /** Only the exact reviewed row identities are removed, never future entries in that scope. */
        public int deleteReviewed(List<RecordRef> reviewed){
            if(reviewed.isEmpty()||reviewed.size()>200)throw new IllegalArgumentException("records");
            List<RecordRef> snapshot=List.copyOf(reviewed);var first=snapshot.getFirst();requireScope(first.scope());
            if(snapshot.stream().anyMatch(r->r.kind()!=first.kind()||!r.scope().equals(first.scope()))||new HashSet<>(snapshot).size()!=snapshot.size())throw new IllegalArgumentException("scope");
            try{return db.write(c->{
                boolean auto=c.getAutoCommit();c.setAutoCommit(false);
                try(var st=c.prepareStatement("DELETE FROM "+(first.kind()==RecordKind.HISTORY?"history_entry WHERE tool_id":"favorite_entry WHERE kind")+"=? AND id=? AND created_at=?")){
                    int count=0;for(var r:snapshot){st.setString(1,r.scope());st.setLong(2,r.id());st.setString(3,r.createdAt());count+=st.executeUpdate();}
                    c.commit();return count;
                }catch(SQLException|RuntimeException e){c.rollback();throw e;}finally{c.setAutoCommit(auto);}
            }).get();}catch(Exception e){throw new IllegalStateException("record deletion",e);}
        }
        private static void requireScope(String s){if(s==null||!s.matches("[A-Za-z0-9_-]{1,80}"))throw new IllegalArgumentException("scope");}
        private static String bounded(String s){if(s==null)return "";return s.length()<=256000?s:s.substring(0,256000)+"\n[preview limited]";}
    }

    public static final class HistoryStore {
        private final SqliteDatabase database;

        private HistoryStore(SqliteDatabase database) {
            this.database = database;
        }

        public void save(String toolId, String summary, String input, String output) {
            save(toolId, summary, input, output, "");
        }

        public void save(String toolId, String summary, String input, String output, String extra) {
            database.writeNow(connection -> {
                try (PreparedStatement insert = connection.prepareStatement("""
                        INSERT INTO history_entry(tool_id, summary, input_text, output_text, extra_data, created_at)
                        VALUES (?, ?, ?, ?, ?, ?)
                        """)) {
                    insert.setString(1, toolId);
                    insert.setString(2, summary);
                    insert.setString(3, input);
                    insert.setString(4, output);
                    insert.setString(5, extra == null ? "" : extra);
                    insert.setString(6, Instant.now().toString());
                    insert.executeUpdate();
                }
                try (PreparedStatement trim = connection.prepareStatement("""
                        DELETE FROM history_entry WHERE tool_id = ? AND id NOT IN (
                          SELECT id FROM history_entry WHERE tool_id = ? ORDER BY id DESC LIMIT 200
                        )
                        """)) {
                    trim.setString(1, toolId);
                    trim.setString(2, toolId);
                    trim.executeUpdate();
                }
                return null;
            });
        }

        public List<HistoryRow> latest(String toolId, int limit) {
            return database.read(connection -> {
                try (PreparedStatement statement = connection.prepareStatement("""
                        SELECT summary, input_text, output_text, created_at, extra_data
                        FROM history_entry WHERE tool_id = ? ORDER BY id DESC LIMIT ?
                        """)) {
                    statement.setString(1, toolId);
                    statement.setInt(2, limit);
                    try (ResultSet result = statement.executeQuery()) {
                        List<HistoryRow> rows = new ArrayList<>();
                        while (result.next()) {
                            rows.add(new HistoryRow(
                                    result.getString(1),
                                    result.getString(2),
                                    result.getString(3),
                                    result.getString(4),
                                    result.getString(5)
                            ));
                        }
                        return List.copyOf(rows);
                    }
                }
            });
        }
    }

    public record HistoryRow(String summary, String input, String output, String createdAt, String extra) {
        public HistoryRow {
            extra = extra == null ? "" : extra;
        }

        public HistoryRow(String summary, String input, String output, String createdAt) {
            this(summary, input, output, createdAt, "");
        }
    }

    public static final class DraftStore {
        private final SqliteDatabase database;

        private DraftStore(SqliteDatabase database) {
            this.database = database;
        }

        public void save(String toolId, String payload) {
            try { saveAsync(toolId,payload).get(15, TimeUnit.SECONDS); }
            catch (Exception exception) { throw new IllegalStateException(exception); }
        }

        public CompletableFuture<Void> saveAsync(String toolId,String payload) {
            return database.write(connection -> {
                try (PreparedStatement statement = connection.prepareStatement("""
                        INSERT INTO tool_draft(tool_id, payload, updated_at) VALUES (?, ?, ?)
                        ON CONFLICT(tool_id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at
                        """)) {
                    statement.setString(1, toolId);
                    statement.setString(2, payload);
                    statement.setString(3, Instant.now().toString());
                    statement.executeUpdate();
                }
                return null;
            });
        }

        /** Exact path or descendant IDs; prefix is literal (not SQL LIKE wildcards). */
        public java.util.List<String> matchingIds(String id) {
            String child=id+"/";
            return database.read(connection -> {
                java.util.List<String> result=new java.util.ArrayList<>();
                try (PreparedStatement statement=connection.prepareStatement(
                        "SELECT tool_id FROM tool_draft WHERE tool_id=? OR substr(tool_id, 1, ?)=?")) {
                    statement.setString(1,id);statement.setInt(2,child.codePointCount(0,child.length()));statement.setString(3,child);
                    try(ResultSet rows=statement.executeQuery()){while(rows.next())result.add(rows.getString(1));}
                }
                return java.util.List.copyOf(result);
            });
        }

        public java.util.List<String> idsStartingWith(String prefix){
            return database.read(connection->{
                var result=new java.util.ArrayList<String>();
                try(PreparedStatement statement=connection.prepareStatement("SELECT tool_id FROM tool_draft WHERE substr(tool_id,1,?)=?")){
                    statement.setInt(1,prefix.codePointCount(0,prefix.length()));statement.setString(2,prefix);
                    try(var rows=statement.executeQuery()){while(rows.next())result.add(rows.getString(1));}
                }
                return java.util.List.copyOf(result);
            });
        }

        public String load(String toolId) {
            return database.read(connection -> {
                try (PreparedStatement statement = connection.prepareStatement(
                        "SELECT payload FROM tool_draft WHERE tool_id = ?")) {
                    statement.setString(1, toolId);
                    try (ResultSet result = statement.executeQuery()) {
                        return result.next() ? result.getString(1) : null;
                    }
                }
            });
        }
    }

    public static final class FavoriteStore {
        private final SqliteDatabase database;

        private FavoriteStore(SqliteDatabase database) {
            this.database = database;
        }

        public void save(String kind, String name, String value) {
            database.writeNow(connection -> {
                try (PreparedStatement statement = connection.prepareStatement("""
                        INSERT INTO favorite_entry(kind, name, value, created_at) VALUES (?, ?, ?, ?)
                        """)) {
                    statement.setString(1, kind);
                    statement.setString(2, name);
                    statement.setString(3, value);
                    statement.setString(4, Instant.now().toString());
                    statement.executeUpdate();
                }
                return null;
            });
        }

        /** Insert into an explicit local collection with a transactionally enforced cap. */
        public void saveCapped(String kind,String name,String value,int cap){
            if(cap<1||cap>10000)throw new IllegalArgumentException("limit");
            database.writeNow(connection->{
                try(PreparedStatement statement=connection.prepareStatement(
                    "INSERT INTO favorite_entry(kind,name,value,created_at) SELECT ?,?,?,? WHERE (SELECT COUNT(*) FROM favorite_entry WHERE kind=?) < ?")){
                    statement.setString(1,kind);statement.setString(2,name);statement.setString(3,value);statement.setString(4,Instant.now().toString());statement.setString(5,kind);statement.setInt(6,cap);
                    if(statement.executeUpdate()!=1)throw new IllegalArgumentException("limit");
                }return null;
            });
        }
        public void deleteScoped(long id,String kind){
            database.writeNow(connection->{try(PreparedStatement statement=connection.prepareStatement("DELETE FROM favorite_entry WHERE id=? AND kind=?")){statement.setLong(1,id);statement.setString(2,kind);statement.executeUpdate();}return null;});
        }

        public boolean update(long id, String kind, String name, String value) {
            try {
                return database.write(connection -> {
                    try (PreparedStatement statement = connection.prepareStatement(
                            "UPDATE favorite_entry SET name = ?, value = ? WHERE id = ? AND kind = ?")) {
                        statement.setString(1, name);
                        statement.setString(2, value);
                        statement.setLong(3, id);
                        statement.setString(4, kind);
                        return statement.executeUpdate() == 1;
                    }
                }).get(15, TimeUnit.SECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new IllegalStateException(e);
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        }

        public void delete(long id) {
            database.writeNow(connection -> {
                try (PreparedStatement statement = connection.prepareStatement(
                        "DELETE FROM favorite_entry WHERE id = ?")) {
                    statement.setLong(1, id);
                    statement.executeUpdate();
                }
                return null;
            });
        }

        public List<FavoriteRow> list(String kind) {
            return database.read(connection -> {
                try (PreparedStatement statement = connection.prepareStatement("""
                        SELECT id, kind, name, value, created_at
                        FROM favorite_entry WHERE kind = ? ORDER BY id DESC
                        """)) {
                    statement.setString(1, kind);
                    try (ResultSet result = statement.executeQuery()) {
                        List<FavoriteRow> rows = new ArrayList<>();
                        while (result.next()) {
                            rows.add(new FavoriteRow(
                                    result.getLong(1),
                                    result.getString(2),
                                    result.getString(3),
                                    result.getString(4),
                                    result.getString(5)
                            ));
                        }
                        return List.copyOf(rows);
                    }
                }
            });
        }
    }

    public record FavoriteRow(long id, String kind, String name, String value, String createdAt) {
    }
}
