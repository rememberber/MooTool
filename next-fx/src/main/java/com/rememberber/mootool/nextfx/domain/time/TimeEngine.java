package com.rememberber.mootool.nextfx.domain.time;

import java.time.*;
import java.time.format.*;
import java.util.List;

public final class TimeEngine {
    public enum Unit { SECONDS, MILLISECONDS }
    public enum Overlap { REQUIRE_CHOICE, EARLIER, LATER }
    public record Result(String local, String offset, String seconds, String millis, String utc) {}
    private static final DateTimeFormatter FORMAT=DateTimeFormatter.ISO_LOCAL_DATE_TIME;
    private TimeEngine(){}
    public static Result timestamp(String value, Unit unit, ZoneId zone){
        if(value==null||value.length()>32||!value.strip().matches("[+-]?[0-9]+(?:\\.[0-9]+)?"))throw new IllegalArgumentException("invalid");
        try{
            var exact=new java.math.BigDecimal(value.strip());
            if(unit==Unit.MILLISECONDS)exact=exact.movePointLeft(3);
            long seconds=exact.setScale(0,java.math.RoundingMode.FLOOR).longValueExact();
            long nanos=exact.subtract(java.math.BigDecimal.valueOf(seconds)).movePointRight(9).longValueExact();
            return result(Instant.ofEpochSecond(seconds,nanos),zone);
        }
        catch(DateTimeException|ArithmeticException|NumberFormatException e){throw new IllegalArgumentException("range");}
    }
    public static Result local(String value,ZoneId zone,Overlap overlap){
        if(value==null||value.length()>64)throw new IllegalArgumentException("invalid");
        LocalDateTime local;
        try{local=LocalDateTime.parse(value.strip().replace(' ','T'),FORMAT);}
        catch(DateTimeException e){throw new IllegalArgumentException("invalid");}
        List<ZoneOffset> offsets=zone.getRules().getValidOffsets(local);
        if(offsets.isEmpty())throw new IllegalArgumentException("gap");
        if(offsets.size()>1&&overlap==Overlap.REQUIRE_CHOICE)throw new IllegalArgumentException("overlap");
        try{return result(local.toInstant(offsets.get(overlap==Overlap.LATER?offsets.size()-1:0)),zone);}
        catch(DateTimeException|ArithmeticException e){throw new IllegalArgumentException("range");}
    }
    public static Result result(Instant instant,ZoneId zone){
        ZonedDateTime local=instant.atZone(zone);
        // Exact fractional seconds/milliseconds; do not floor negative instants or truncate precision.
        var seconds=java.math.BigDecimal.valueOf(instant.getEpochSecond()).add(java.math.BigDecimal.valueOf(instant.getNano(),9));
        return new Result(FORMAT.format(local.toLocalDateTime()),local.getOffset().getId(),seconds.stripTrailingZeros().toPlainString(),
            seconds.movePointRight(3).stripTrailingZeros().toPlainString(),instant.toString());
    }
}
