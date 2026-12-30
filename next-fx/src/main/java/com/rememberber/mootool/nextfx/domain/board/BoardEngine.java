package com.rememberber.mootool.nextfx.domain.board;
import java.util.function.IntPredicate;

public final class BoardEngine {
 private BoardEngine(){}
 public enum Theme {
  SUNBEAM("#F4CE57","#183832"),CORAL("#F36B55","#FFF7EC"),COBALT("#3459D4","#F3F5FF"),
  FOREST("#0F4A3A","#E8F0C2"),PAPER("#EFE9DC","#29241F"),MIDNIGHT("#151821","#E8F0FF");
  public final String background,foreground;
  Theme(String bg,String fg){background=bg;foreground=fg;}
 }
 public enum Alignment{LEFT,CENTER}
 public enum Preset{
  AWAY(Theme.SUNBEAM),CLOSED(Theme.CORAL),REST(Theme.PAPER),BUSY(Theme.COBALT),MEETING(Theme.FOREST),
  QUIET(Theme.MIDNIGHT),MAINTENANCE(Theme.COBALT),CALL(Theme.FOREST);
  public final Theme theme;Preset(Theme t){theme=t;}
 }
 public record State(String message,Theme theme,Alignment alignment,int scale){
  public State{message=clip(message);if(theme==null||alignment==null)throw new IllegalArgumentException("board");scale=snap(scale);}
 }
 public static String clip(String value){
  if(value==null)return "";
  if(value.length()<=80)return value;
  int n=80;if(Character.isHighSurrogate(value.charAt(79))&&Character.isLowSurrogate(value.charAt(80)))n--;
  return value.substring(0,n);
 }
 public static int snap(int value){return Math.clamp(Math.floorDiv(value,5)*5,70,130);}
 public static int fit(double height,int scale,IntPredicate fits){
  int low=8,high=Math.max(low,Math.min(280,(int)(Math.max(0,height)*.72*snap(scale)/100)));
  while(low<high){int mid=(low+high+1)/2;if(fits.test(mid))low=mid;else high=mid-1;}return low;
 }
}
