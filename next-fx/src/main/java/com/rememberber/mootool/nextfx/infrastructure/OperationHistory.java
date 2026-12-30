package com.rememberber.mootool.nextfx.infrastructure;

import java.util.Objects;
import java.util.function.BooleanSupplier;

/** Optional, local, typed operation counts. There is deliberately no string/input/output parameter. */
public final class OperationHistory {
    public enum Operation {
        CODE_RUN("java"), DNS("net"), PING("net"), WHOIS("net"), LOCAL_NETWORK("net"),
        ENV_APPLY("variables"), HOSTS_APPLY("host"), IMAGE_IMPORT("image"), IMAGE_EXPORT("image"),
        IMAGE_COMPRESS("image"), IMAGE_WATERMARK("image"), IMAGE_VECTOR("image"),
        PDF_SPLIT("pdf"), PDF_MERGE("pdf"), PDF_COMPRESS("pdf");
        private final String scope;
        Operation(String scope){this.scope=scope;}
    }
    private final SqliteDatabase database;
    private final BooleanSupplier enabled;
    public OperationHistory(SqliteDatabase database,BooleanSupplier enabled){this.database=database;this.enabled=Objects.requireNonNull(enabled);}
    public static OperationHistory disabled(){return new OperationHistory(null,()->false);}
    public void record(Operation operation,int completed,int failed,int remaining){
        Objects.requireNonNull(operation);
        if(database==null||!enabled.getAsBoolean()||completed<0||failed<0||remaining<0||completed>10000||failed>10000||remaining>10000)return;
        // History is supplemental; never misreport the actual file or system operation on a history failure.
        try{database.history().save(operation.scope,operation.name()+" · completed="+completed+" · failed="+failed+" · remaining="+remaining,"","");}
        catch(RuntimeException ignored){}
    }
}
