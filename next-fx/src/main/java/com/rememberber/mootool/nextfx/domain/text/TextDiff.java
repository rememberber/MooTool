package com.rememberber.mootool.nextfx.domain.text;

import java.util.*;
import java.util.function.BiPredicate;
import java.util.concurrent.CancellationException;

/** Bounded exact Myers shortest edit script for line alignment and Unicode code-point spans. */
public final class TextDiff {
    public static final int MAX_CHARS=8_000_000, MAX_LINES=60_000, MAX_LINE_DISTANCE=1024;
    private static final long MAX_COMPARISONS=12_000_000;
    public enum Kind { SAME, REMOVE, ADD, CHANGE }
    public record Part(String text,boolean changed){}
    public record Row(Integer leftNumber,Integer rightNumber,String left,String right,Kind kind,List<Part> leftParts,List<Part> rightParts){}
    public record Result(List<Row> rows,int removed,int added,int changed,boolean characterDetailLimited) {
        public Result { rows=List.copyOf(rows); }
        public String unified(){
            StringBuilder s=new StringBuilder();
            for(Row r:rows){
                switch(r.kind){
                    case SAME -> s.append(" ").append(r.left).append('\n');
                    case REMOVE -> s.append("-").append(r.left).append('\n');
                    case ADD -> s.append("+").append(r.right).append('\n');
                    case CHANGE -> {s.append("-").append(r.left).append('\n');s.append("+").append(r.right).append('\n');}
                }
            }return s.toString();
        }
    }
    private enum Op { SAME, REMOVE, ADD }
    private record Edit(Op op,int left,int right){}
    private record Details(List<Part> l,List<Part> r,boolean limited){}
    private TextDiff(){}

    public static Result compare(String left,String right,boolean ignoreWhitespace){
        Objects.requireNonNull(left);Objects.requireNonNull(right);
        if(left.length()>MAX_CHARS||right.length()>MAX_CHARS)throw new IllegalArgumentException("diff.limit");
        List<String> a=lines(left),b=lines(right);
        if(a.size()>MAX_LINES||b.size()>MAX_LINES)throw new IllegalArgumentException("diff.limit");
        List<String> la=ignoreWhitespace?a.stream().map(TextDiff::withoutWhitespace).toList():a;
        List<String> lb=ignoreWhitespace?b.stream().map(TextDiff::withoutWhitespace).toList():b;
        List<Edit> edits=shortest(la,lb,Objects::equals,MAX_LINE_DISTANCE);
        List<Row> rows=new ArrayList<>();int removed=0,added=0,changed=0;boolean limited=false;long detailBudget=1_000_000;
        for(int i=0;i<edits.size();){
            interrupted();Edit e=edits.get(i);
            if(e.op==Op.SAME){String x=a.get(e.left),y=b.get(e.right);rows.add(new Row(e.left+1,e.right+1,x,y,Kind.SAME,List.of(new Part(x,false)),List.of(new Part(y,false))));i++;continue;}
            List<Integer> dels=new ArrayList<>(),adds=new ArrayList<>();
            while(i<edits.size()&&edits.get(i).op!=Op.SAME){Edit d=edits.get(i++);if(d.op==Op.REMOVE)dels.add(d.left);else adds.add(d.right);}
            int pairs=Math.min(dels.size(),adds.size());
            for(int k=0;k<pairs;k++){
                int j=dels.get(k),h=adds.get(k);String x=a.get(j),y=b.get(h);detailBudget-=x.length()+y.length();
                Details d=detailBudget<0?whole(x,y):detail(x,y);limited|=d.limited;
                rows.add(new Row(j+1,h+1,x,y,Kind.CHANGE,d.l,d.r));changed++;
            }
            for(int k=pairs;k<dels.size();k++){int j=dels.get(k);String x=a.get(j);rows.add(new Row(j+1,null,x,"",Kind.REMOVE,List.of(new Part(x,true)),List.of()));removed++;}
            for(int k=pairs;k<adds.size();k++){int j=adds.get(k);String y=b.get(j);rows.add(new Row(null,j+1,"",y,Kind.ADD,List.of(),List.of(new Part(y,true))));added++;}
        }
        return new Result(rows,removed,added,changed,limited);
    }
    private static List<String> lines(String s){return s.isEmpty()?List.of():Arrays.asList(s.replace("\r\n","\n").replace('\r','\n').split("\n",-1));}
    private static String withoutWhitespace(String s){StringBuilder b=new StringBuilder();s.codePoints().filter(c->!Character.isWhitespace(c)&&!Character.isSpaceChar(c)).forEach(b::appendCodePoint);return b.toString();}
    private static Details whole(String a,String b){return new Details(List.of(new Part(a,true)),List.of(new Part(b,true)),true);}
    private static Details detail(String a,String b){
        if(a.length()+b.length()>50_000)return whole(a,b);
        List<Integer> x=a.codePoints().boxed().toList(),y=b.codePoints().boxed().toList();
        try{
            Parts l=new Parts(),r=new Parts();
            for(Edit e:shortest(x,y,Objects::equals,512)){
                if(e.op==Op.SAME){l.add(x.get(e.left),false);r.add(y.get(e.right),false);}
                else if(e.op==Op.REMOVE)l.add(x.get(e.left),true);
                else r.add(y.get(e.right),true);
            }return new Details(l.finish(),r.finish(),false);
        }catch(IllegalArgumentException limit){return whole(a,b);}
    }
    private static final class Parts {
        final List<Part> out=new ArrayList<>();final StringBuilder run=new StringBuilder();boolean changed;
        void add(int cp,boolean next){if(run.length()>0&&changed!=next)flush();changed=next;run.appendCodePoint(cp);}
        void flush(){if(run.length()>0){out.add(new Part(run.toString(),changed));run.setLength(0);}}
        List<Part> finish(){flush();return List.copyOf(out);}
    }
    private static void interrupted(){if(Thread.currentThread().isInterrupted())throw new CancellationException();}
    private static <T> List<Edit> shortest(List<T> a,List<T> b,BiPredicate<T,T> equal,int cap){
        int n=a.size(),m=b.size();
        // For entirely empty sides emit direct edits even for long documents.
        if(n==0||m==0){List<Edit> direct=new ArrayList<>(n+m);for(int i=0;i<n;i++)direct.add(new Edit(Op.REMOVE,i,-1));for(int i=0;i<m;i++)direct.add(new Edit(Op.ADD,-1,i));return direct;}
        int max=Math.min(cap,n+m),off=max+1;
        if(Math.abs(n-m)>max)throw new IllegalArgumentException("diff.distance");
        int[] v=new int[2*max+3];Arrays.fill(v,-1);v[off+1]=0;
        List<int[]> trace=new ArrayList<>();long comparisons=0;
        for(int d=0;d<=max;d++){
            interrupted();
            for(int k=-d;k<=d;k+=2){
                int x=(k==-d||k!=d&&v[off+k-1]<v[off+k+1])?v[off+k+1]:v[off+k-1]+1;
                int y=x-k;
                while(x<n&&y<m&&x>=0&&y>=0){
                    if(++comparisons>MAX_COMPARISONS)throw new IllegalArgumentException("diff.distance");
                    if(!equal.test(a.get(x),b.get(y)))break;
                    x++;y++;
                    if((comparisons&65535)==0)interrupted();
                }
                v[off+k]=x;
                if(x>=n&&y>=m){trace.add(v.clone());return backtrack(trace,n,m,off);}
            }
            trace.add(v.clone());
        }
        throw new IllegalArgumentException("diff.distance");
    }
    private static List<Edit> backtrack(List<int[]> trace,int x,int y,int off){
        List<Edit> out=new ArrayList<>();
        for(int d=trace.size()-1;d>0;d--){
            int[] v=trace.get(d-1);int k=x-y;
            int pk=(k==-d||k!=d&&v[off+k-1]<v[off+k+1])?k+1:k-1;
            int px=v[off+pk],py=px-pk;
            while(x>px&&y>py){out.add(new Edit(Op.SAME,--x,--y));}
            if(x==px)out.add(new Edit(Op.ADD,-1,--y));else out.add(new Edit(Op.REMOVE,--x,-1));
        }
        while(x>0&&y>0)out.add(new Edit(Op.SAME,--x,--y));
        while(x>0)out.add(new Edit(Op.REMOVE,--x,-1));
        while(y>0)out.add(new Edit(Op.ADD,-1,--y));
        Collections.reverse(out);return List.copyOf(out);
    }
}
