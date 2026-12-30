package com.rememberber.mootool.nextfx.domain.calculator;

import java.math.*;
import java.util.Set;

/** Local arithmetic only; exact add/subtract/multiply, 34 significant digits for nonterminating division. */
public final class CalculatorEngine {
    private CalculatorEngine() {}
    public static String evaluate(String input) {
        if(input==null||input.length()>500)throw new IllegalArgumentException("limit");
        Parser parser=new Parser(input);
        BigDecimal value=parser.sum(0);
        parser.space();
        if(parser.at!=input.length())throw new IllegalArgumentException("invalid");
        return checked(value).stripTrailingZeros().toPlainString();
    }
    private static BigDecimal checked(BigDecimal value) {
        if(value.precision()>4096||Math.abs((long)value.scale())>4096||Math.abs((long)value.precision()-value.scale())>4096)
            throw new IllegalArgumentException("limit");
        return value;
    }
    private static final class Parser {
        final String text; int at;
        Parser(String text){this.text=text;}
        void space(){while(at<text.length()&&Character.isWhitespace(text.charAt(at)))at++;}
        boolean take(char c){space();if(at<text.length()&&text.charAt(at)==c){at++;return true;}return false;}
        BigDecimal sum(int depth){
            if(depth>64)throw new IllegalArgumentException("limit");
            BigDecimal value=product(depth);
            while(true){if(take('+'))value=checked(value.add(product(depth)));
            else if(take('-'))value=checked(value.subtract(product(depth)));else return value;}
        }
        BigDecimal product(int depth){
            BigDecimal value=atom(depth);
            while(true){if(take('*'))value=checked(value.multiply(atom(depth)));
            else if(take('/')){BigDecimal right=atom(depth);if(right.signum()==0)throw new IllegalArgumentException("zero");
                try{value=checked(value.divide(right));}catch(ArithmeticException e){value=checked(value.divide(right,MathContext.DECIMAL128));}
            }else return value;}
        }
        BigDecimal atom(int depth){
            if(depth>64)throw new IllegalArgumentException("limit");
            if(take('+'))return atom(depth+1);
            if(take('-'))return atom(depth+1).negate();
            if(take('(')){BigDecimal v=sum(depth+1);if(!take(')'))throw new IllegalArgumentException("invalid");return v;}
            space();int start=at;boolean digits=false;while(at<text.length()&&digit(text.charAt(at))){at++;digits=true;}
            if(at<text.length()&&text.charAt(at)=='.'){at++;while(at<text.length()&&digit(text.charAt(at))){at++;digits=true;}}
            if(!digits)throw new IllegalArgumentException("invalid");
            if(at<text.length()&&(text.charAt(at)=='e'||text.charAt(at)=='E')){
                at++;if(at<text.length()&&(text.charAt(at)=='+'||text.charAt(at)=='-'))at++;
                int begin=at;while(at<text.length()&&digit(text.charAt(at)))at++;
                if(at==begin||at-begin>4)throw new IllegalArgumentException("limit");
            }
            try{return checked(new BigDecimal(text.substring(start,at)));}catch(NumberFormatException e){throw new IllegalArgumentException("invalid");}
        }
        boolean digit(char c){return c>='0'&&c<='9';}
    }
    private static BigInteger integer(String text,int radix) {
        if(!Set.of(2,10,16).contains(radix)||text==null||text.length()>4097)throw new IllegalArgumentException("limit");
        String s=text.strip();
        String pattern=switch(radix){case 2->"[+-]?[01]+";case 10->"[+-]?[0-9]+";default->"[+-]?[0-9a-fA-F]+";};
        if(!s.matches(pattern))throw new IllegalArgumentException("integer");
        return new BigInteger(s,radix);
    }
    public static String base(String text,int from,int to){
        if(!Set.of(2,10,16).contains(to))throw new IllegalArgumentException("invalid");
        String result=integer(text,from).toString(to);
        if(result.length()>17000)throw new IllegalArgumentException("limit");return result;
    }
    public static String gcd(String a,String b){return integer(a,10).gcd(integer(b,10)).toString();}
    public static String lcm(String a,String b){
        BigInteger x=integer(a,10),y=integer(b,10);if(x.signum()==0||y.signum()==0)return "0";
        return x.divide(x.gcd(y)).multiply(y).abs().toString();
    }
    public static String combinatoric(String first,String second,boolean choose){
        int n,m;try{if(first.length()>5||second.length()>5)throw new NumberFormatException();n=Integer.parseInt(first.strip());m=Integer.parseInt(second.strip());}
        catch(NumberFormatException e){throw new IllegalArgumentException("integer");}
        if(n<0||n>5000||m<0||m>n)throw new IllegalArgumentException("range");
        if(choose)m=Math.min(m,n-m);
        BigInteger v=BigInteger.ONE;
        for(int i=1;i<=m;i++){v=v.multiply(BigInteger.valueOf(n-i+1));if(choose)v=v.divide(BigInteger.valueOf(i));}
        return v.toString();
    }
}
