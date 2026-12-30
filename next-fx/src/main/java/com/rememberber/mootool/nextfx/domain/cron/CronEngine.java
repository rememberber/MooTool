package com.rememberber.mootool.nextfx.domain.cron;

import java.time.*;
import java.util.*;
import java.util.function.Predicate;

/** Explicit bounded six/seven-field Quartz-style subset. Never executes jobs. */
public final class CronEngine {
    private CronEngine(){}
    public record Schedule(String expression, SortedSet<Integer> seconds,SortedSet<Integer> minutes,SortedSet<Integer> hours,
                           Predicate<LocalDate> day,SortedSet<Integer> months,SortedSet<Integer> years){}
    private static final Map<String,Integer> MONTHS=names("JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC");
    private static final Map<String,Integer> DAYS=names("SUN MON TUE WED THU FRI SAT");
    private static Map<String,Integer> names(String names){Map<String,Integer> result=new HashMap<>();int i=1;for(String name:names.split(" "))result.put(name,i++);return result;}
    public static String[] split(String expression){
        if(expression==null||expression.length()>512)throw invalid();
        String[] f=expression.strip().toUpperCase(Locale.ROOT).split("\\s+");
        if(f.length!=6&&f.length!=7)throw invalid();
        return f;
    }
    public static Schedule parse(String expression){
        String[] f=split(expression);boolean dayQuestion=f[3].equals("?"),weekQuestion=f[5].equals("?");
        if(dayQuestion==weekQuestion)throw invalid();
        return new Schedule(String.join(" ",f),field(f[0],0,59,Map.of()),field(f[1],0,59,Map.of()),field(f[2],0,23,Map.of()),
            dayQuestion?week(f[5]):monthDay(f[3]),field(f[4],1,12,MONTHS),field(f.length==7?f[6]:"*",1970,2199,Map.of()));
    }
    private static IllegalArgumentException invalid(){return new IllegalArgumentException("invalid");}
    private static int number(String token,int min,int max,Map<String,Integer> names){
        Integer named=names.get(token);int n;
        if(named!=null)n=named;
        else{if(!token.matches("[0-9]{1,4}"))throw invalid();n=Integer.parseInt(token);}
        if(n<min||n>max)throw invalid();return n;
    }
    private static SortedSet<Integer> field(String value,int min,int max,Map<String,Integer> names){
        SortedSet<Integer> out=new TreeSet<>();
        for(String part:value.split(",",-1)){
            String[] steps=part.split("/",-1);if(steps.length>2)throw invalid();
            int step=steps.length==2?number(steps[1],1,max-min+1,Map.of()):1;
            int a,b;String key=steps[0];
            if(key.equals("*")){a=min;b=max;}
            else if(key.contains("-")){String[] ends=key.split("-",-1);if(ends.length!=2)throw invalid();a=number(ends[0],min,max,names);b=number(ends[1],min,max,names);}
            else{a=number(key,min,max,names);b=steps.length==2?max:a;}
            if(a>b)throw invalid();for(int i=a;i<=b;i+=step)out.add(i);
        }
        if(out.isEmpty())throw invalid();return Collections.unmodifiableSortedSet(out);
    }
    private static Predicate<LocalDate> monthDay(String s){
        if(s.equals("L"))return d->d.getDayOfMonth()==d.lengthOfMonth();
        if(s.equals("LW"))return d->d.equals(weekday(d.withDayOfMonth(d.lengthOfMonth())));
        if(s.matches("L-[0-9]{1,2}")){int n=number(s.substring(2),1,30,Map.of());return d->d.getDayOfMonth()==d.lengthOfMonth()-n;}
        if(s.matches("[0-9]{1,2}W")){int n=number(s.substring(0,s.length()-1),1,31,Map.of());return d->n<=d.lengthOfMonth()&&d.equals(weekday(d.withDayOfMonth(n)));}
        SortedSet<Integer> values=field(s,1,31,Map.of());return d->values.contains(d.getDayOfMonth());
    }
    private static LocalDate weekday(LocalDate day){
        if(day.getDayOfWeek()==DayOfWeek.SATURDAY)return day.getDayOfMonth()==1?day.plusDays(2):day.minusDays(1);
        if(day.getDayOfWeek()==DayOfWeek.SUNDAY)return day.getDayOfMonth()==day.lengthOfMonth()?day.minusDays(2):day.plusDays(1);
        return day;
    }
    private static int quartzDay(LocalDate d){return d.getDayOfWeek().getValue()%7+1;}
    private static Predicate<LocalDate> week(String s){
        if(s.equals("L"))return d->quartzDay(d)==7;
        if(s.endsWith("L")){int n=number(s.substring(0,s.length()-1),1,7,DAYS);return d->quartzDay(d)==n&&d.plusWeeks(1).getMonth()!=d.getMonth();}
        if(s.contains("#")){String[] p=s.split("#",-1);if(p.length!=2)throw invalid();int n=number(p[0],1,7,DAYS),occ=number(p[1],1,5,Map.of());return d->quartzDay(d)==n&&(d.getDayOfMonth()-1)/7+1==occ;}
        SortedSet<Integer> values=field(s,1,7,DAYS);return d->values.contains(quartzDay(d));
    }
    public static List<ZonedDateTime> next(Schedule schedule,ZoneId zone,Instant after,int count){
        if(count<1||count>100)throw invalid();
        LocalDate begin=after.atZone(zone).toLocalDate(),first=LocalDate.of(1970,1,1),last=LocalDate.of(2199,12,31);
        if(begin.isBefore(first))begin=first;
        List<ZonedDateTime> result=new ArrayList<>();
        for(LocalDate date=begin;!date.isAfter(last)&&result.size()<count;date=date.plusDays(1)){
            if(Thread.currentThread().isInterrupted())throw new IllegalArgumentException("cancelled");
            if(!schedule.years().contains(date.getYear())||!schedule.months().contains(date.getMonthValue())||!schedule.day().test(date))continue;
            // Sort by actual instant: a repeated DST hour has two valid offsets.
            int needed=count-result.size();
            PriorityQueue<Instant> earliest=new PriorityQueue<>(Comparator.reverseOrder());
            for(int h:schedule.hours())for(int m:schedule.minutes())for(int s:schedule.seconds()){
                if(Thread.currentThread().isInterrupted())throw new IllegalArgumentException("cancelled");
                LocalDateTime local=date.atTime(h,m,s);
                for(ZoneOffset offset:zone.getRules().getValidOffsets(local)){
                    Instant candidate=local.toInstant(offset);
                    if(!candidate.isAfter(after))continue;
                    if(earliest.size()<needed)earliest.add(candidate);
                    else if(candidate.isBefore(earliest.peek())){earliest.poll();earliest.add(candidate);}
                }
            }
            earliest.stream().sorted().map(i->i.atZone(zone)).forEach(result::add);
        }
        return List.copyOf(result);
    }
}
