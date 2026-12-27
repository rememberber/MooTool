package com.luoboduner.moo.tool.ui.component;

import com.luoboduner.moo.tool.util.I18n;
import com.luoboduner.moo.tool.util.StructuredDataTools;

import javax.swing.*;
import javax.swing.text.JTextComponent;
import java.awt.*;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Callable;
import java.util.function.Consumer;

/** Shared local-only, single-flight background operation UI for structured tools. */
public final class StructuredDataUi {
    private StructuredDataUi(){}
    public static String tr(String en,String zh,String ja){
        return switch(I18n.getLocaleTag()){case I18n.LOCALE_ZH_CN->zh;case I18n.LOCALE_JA->ja;default->en;};
    }
    public static String detail(Throwable error){
        Throwable e=error instanceof ExecutionException && error.getCause()!=null?error.getCause():error;
        String message=e.getMessage();
        if(message==null||message.isBlank())message=e.getClass().getSimpleName();
        if(e instanceof StructuredDataTools.SyntaxFailure failure&&failure.line()>0&&failure.column()>0)
            return tr("Line ","第 ","行 ")+failure.line()+tr(", column "," 行，第 ","、列 ")+failure.column()+": "+message;
        return message;
    }
    public static void locate(JTextComponent area,Throwable error){
        Throwable e=error instanceof ExecutionException&&error.getCause()!=null?error.getCause():error;
        if(!(e instanceof StructuredDataTools.SyntaxFailure failure)||failure.line()<1||failure.column()<1)return;
        try{
            var root=area.getDocument().getDefaultRootElement();
            if(failure.line()>root.getElementCount())return;
            var row=root.getElement(failure.line()-1);
            int offset=Math.min(Math.min(row.getStartOffset()+failure.column()-1,row.getEndOffset()-1),area.getDocument().getLength());
            area.requestFocusInWindow();area.setCaretPosition(Math.max(0,offset));
        }catch(RuntimeException ignored){}
    }
    public static <T> boolean run(JComponent owner,Callable<T> action,Consumer<T> finished,Consumer<Throwable> failed){
        if(Boolean.TRUE.equals(owner.getClientProperty("structured.running")))return false;
        owner.putClientProperty("structured.running",true);
        owner.setCursor(Cursor.getPredefinedCursor(Cursor.WAIT_CURSOR));
        new SwingWorker<T,Void>(){
            @Override protected T doInBackground() throws Exception{return action.call();}
            @Override protected void done(){
                try{finished.accept(get());}catch(Exception e){failed.accept(e);}
                finally{owner.putClientProperty("structured.running",false);owner.setCursor(Cursor.getDefaultCursor());}
            }
        }.execute();
        return true;
    }
}
