package com.rememberber.mootool.nextfx.features.network;
import com.rememberber.mootool.nextfx.domain.network.NetworkEngine;
import com.rememberber.mootool.nextfx.application.AppExecutors;
import com.rememberber.mootool.nextfx.infrastructure.OperationHistory.Operation;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import com.rememberber.mootool.nextfx.ui.shell.ToolActionEvent;
import javafx.application.Platform;
import javafx.geometry.Insets;
import javafx.scene.control.*;
import javafx.scene.layout.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Supplier;
public final class NetworkView extends BorderPane {
 private com.rememberber.mootool.nextfx.infrastructure.OperationHistory history=com.rememberber.mootool.nextfx.infrastructure.OperationHistory.disabled();
 public NetworkView withOperationHistory(com.rememberber.mootool.nextfx.infrastructure.OperationHistory value){history=java.util.Objects.requireNonNull(value);return this;}
 private final Translator t;private final AppExecutors ex;private final AtomicLong revision=new AtomicLong();private Future<?> task;
 private final TextField host=new TextField("localhost"),ip=new TextField("127.0.0.1"),decimal=new TextField("2130706433");
 private final TextArea output=new TextArea();private final Label status=new Label();
 public NetworkView(Translator t,AppExecutors ex){
  this.t=t;getStyleClass().add("precision-p4");this.ex=ex;host.setId("network-host");ip.setId("network-ip");decimal.setId("network-decimal");
  limit(host,253);limit(ip,15);limit(decimal,10);output.setId("network-output");output.setEditable(false);output.setWrapText(true);output.getStyleClass().add("mt-code-area");
  Label title=new Label(t.t("app.nav.net"));title.getStyleClass().add("mt-section-title");Label hint=new Label(t.t("netfx.hint"));hint.setWrapText(true);
  Button toLong=button("toLong",()->{try{decimal.setText(Long.toString(NetworkEngine.ipv4ToLong(ip.getText())));status.setText("");}catch(RuntimeException e){status.setText(t.t("netfx.invalid"));}});toLong.setId("network-to-long");
  Button toIp=button("toIp",()->{try{ip.setText(NetworkEngine.longToIpv4(decimal.getText()));status.setText("");}catch(RuntimeException e){status.setText(t.t("netfx.invalid"));}});
  Button dns=button("dns",()->network(NetworkEngine.Kind.DNS));dns.setId("network-dns");dns.getStyleClass().add("primary");
  Button ping=button("ping",()->network(NetworkEngine.Kind.PING));Button whois=button("whois",()->network(NetworkEngine.Kind.WHOIS));Button local=button("local",()->run(Operation.LOCAL_NETWORK,()->new NetworkEngine.Result(NetworkEngine.localAddresses(),0,false,0)));
  Button cancel=button("cancel",()->{invalidate();status.setText(t.t("netfx.cancelled"));});
  Button copy=button("copy",()->{output.selectAll();output.copy();output.deselect();});
  Button detach=new Button(t.t("toolWindow.detach"));detach.setOnAction(e->fireEvent(new ToolActionEvent(ToolActionEvent.DETACH)));
  VBox actions=new VBox(10,title,hint,new Label("IPv4"),ip,toLong,new Label(t.t("netfx.decimal")),decimal,toIp,new Separator(),new Label(t.t("netfx.host")),host,new FlowPane(8,8,dns,ping,whois,local,cancel,copy,detach));actions.setPadding(new Insets(12));actions.setMinWidth(270);
  VBox results=new VBox(8,new Label(t.t("netfx.result")),output,status);results.setPadding(new Insets(12));VBox.setVgrow(output,Priority.ALWAYS);status.setWrapText(true);
  SplitPane split=new SplitPane(results,actions);split.setDividerPositions(.65);setCenter(split);host.textProperty().addListener((o,a,b)->invalidate());
 }
 private static void limit(TextField f,int max){f.setTextFormatter(new TextFormatter<String>(c->c.getControlNewText().length()<=max?c:null));}
 private Button button(String k,Runnable fn){Button b=new Button(t.t("netfx."+k));b.setOnAction(e->fn.run());return b;}
 private void invalidate(){revision.incrementAndGet();if(task!=null)task.cancel(true);output.clear();status.setText("");}
 private void network(NetworkEngine.Kind kind){
  String value=host.getText();invalidate();long id=revision.get();status.setText(t.t("netfx.busy"));
  var latest=new java.util.concurrent.atomic.AtomicReference<String>("");var queued=new java.util.concurrent.atomic.AtomicBoolean();
  task=ex.io().submit(()->{
   try{var result=NetworkEngine.execute(kind,value,()->revision.get()!=id||Thread.currentThread().isInterrupted(),chunk->{
       latest.set(chunk);if(queued.compareAndSet(false,true))Platform.runLater(()->{queued.set(false);if(revision.get()==id)output.setText(latest.get());});
    });if(revision.get()==id)history.record(Operation.valueOf(kind.name()),result.exitCode()==0?1:0,result.exitCode()==0?0:1,0);
    Platform.runLater(()->{if(revision.get()!=id)return;output.setText(result.text());status.setText(t.t("netfx.exit")+": "+result.exitCode()+" · "+result.millis()+" ms"+(result.truncated()?" · "+t.t("netfx.truncated"):""));});
   }catch(Exception e){if(revision.get()==id)history.record(Operation.valueOf(kind.name()),0,1,0);Platform.runLater(()->{if(revision.get()==id){status.setText(t.t("netfx.error."+(e instanceof IllegalArgumentException?e.getMessage():"network")));}});}
  });
 }
 private void run(Operation operation,Supplier<NetworkEngine.Result> compute){invalidate();long id=revision.get();status.setText(t.t("netfx.busy"));task=ex.io().submit(()->{try{var result=compute.get();if(revision.get()==id)history.record(operation,result.exitCode()==0?1:0,result.exitCode()==0?0:1,0);Platform.runLater(()->{if(revision.get()!=id)return;output.setText(result.text());status.setText(t.t("netfx.exit")+": "+result.exitCode()+" · "+result.millis()+" ms"+(result.truncated()?" · "+t.t("netfx.truncated"):""));});}catch(IllegalArgumentException e){if(revision.get()==id)history.record(operation,0,1,0);Platform.runLater(()->{if(revision.get()==id)status.setText(t.t("netfx.error."+e.getMessage()));});}});}
 public void close(){invalidate();}
}
