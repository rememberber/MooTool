package com.rememberber.mootool.nextfx.domain.editor;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CancellationException;
import java.util.regex.Pattern;

/** User-entered regular expressions run only on a bounded worker and check deadline in charAt. */
public final class BoundedFind {
    private BoundedFind(){}
    public static final int MAX_MATCHES=100_000, MAX_REGEX_CHARS=500_000;
    public record Search(List<FindMatch> matches,boolean limited){public Search{matches=List.copyOf(matches);}}
    public static Search search(String text,String query,FindReplaceOptions options){
        if(query==null||query.isEmpty())return new Search(List.of(),false);
        if(query.length()>8192||text.length()>8_000_000||options.regex()&&text.length()>MAX_REGEX_CHARS)throw new IllegalArgumentException("find.limit");
        String pattern=options.regex()?query:Pattern.quote(query);
        if(options.wholeWord())pattern="\\b(?:"+pattern+")\\b";
        int flags=Pattern.UNICODE_CHARACTER_CLASS;if(!options.matchCase())flags|=Pattern.CASE_INSENSITIVE|Pattern.UNICODE_CASE;
        long deadline=System.nanoTime()+1_500_000_000L;var seq=new Timed(text,0,text.length(),deadline);
        try{
            var matcher=Pattern.compile(pattern,flags).matcher(seq);
            List<FindMatch> matches=new ArrayList<>();
            while(matcher.find()){
                seq.check();
                if(matcher.start()==matcher.end())continue;
                if(matches.size()==MAX_MATCHES)return new Search(matches,true);
                matches.add(new FindMatch(matcher.start(),matcher.end()));
            }
            return new Search(matches,false);
        }catch(StackOverflowError e){throw new IllegalArgumentException("find.limit");}
    }
    public static String replace(String text,List<FindMatch> matches,String replacement){
        long size=text.length();for(var match:matches){size+=(long)replacement.length()-(match.end()-match.start());if(size>12_000_000)throw new IllegalArgumentException("find.limit");}
        var out=new StringBuilder((int)Math.max(size,0));int prev=0;for(var match:matches){out.append(text,prev,match.start()).append(replacement);prev=match.end();}return out.append(text,prev,text.length()).toString();
    }
    private record Timed(String text,int start,int end,long deadline) implements CharSequence {
        void check(){if(Thread.currentThread().isInterrupted())throw new CancellationException();if(System.nanoTime()>deadline)throw new IllegalArgumentException("find.limit");}
        @Override public int length(){return end-start;}
        @Override public char charAt(int i){check();return text.charAt(start+i);}
        @Override public CharSequence subSequence(int a,int b){check();return new Timed(text,start+a,start+b,deadline);}
        @Override public String toString(){check();return text.substring(start,end);}
    }
}
