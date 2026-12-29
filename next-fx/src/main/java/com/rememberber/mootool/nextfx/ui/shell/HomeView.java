package com.rememberber.mootool.nextfx.ui.shell;

import com.rememberber.mootool.nextfx.app.ProductIdentity;
import com.rememberber.mootool.nextfx.platform.DesktopLinks;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import javafx.geometry.Insets;
import javafx.geometry.Pos;
import javafx.scene.control.Hyperlink;
import javafx.scene.control.Button;
import javafx.scene.control.TitledPane;
import javafx.scene.layout.Priority;
import javafx.scene.layout.StackPane;
import javafx.scene.canvas.Canvas;
import javafx.scene.paint.Color;
import com.rememberber.mootool.nextfx.app.ToolRegistry;
import com.rememberber.mootool.nextfx.domain.ToolId;
import javafx.scene.control.Label;
import javafx.scene.control.ScrollPane;
import javafx.scene.image.Image;
import javafx.scene.image.ImageView;
import javafx.scene.layout.FlowPane;
import javafx.scene.layout.HBox;
import javafx.scene.layout.VBox;

import java.util.List;

public final class HomeView extends ScrollPane {

    public HomeView(ProductIdentity identity, Translator translator) {
        getStyleClass().add("mt-home");
        setFitToWidth(true);
        VBox content = new VBox(20);
        content.getStyleClass().add("mt-home-content");
        content.setPadding(new Insets(24, 28, 40, 28));
        content.setMaxWidth(1100);

        HBox hero = new HBox(20);
        hero.setAlignment(Pos.CENTER_LEFT);
        ImageView logo = new ImageView(new Image(HomeView.class.getResource("/brand/mootool-logo.png").toExternalForm()));
        logo.setFitWidth(62);
        logo.setFitHeight(62);
        hero.getStyleClass().add("precision-hero");
        logo.setPreserveRatio(true);
        VBox identityBox = new VBox(6);
        Hyperlink website = link("mootool.luoboduner.com", () -> DesktopLinks.open("home"));
        Label title = new Label("MooTool Next FX");
        title.getStyleClass().add("mt-home-title");
        Label version = new Label("v" + identity.version());
        version.getStyleClass().add("mt-home-version");
        Label tagline = new Label(translator.t("app.home.tagline"));
        tagline.getStyleClass().add("mt-muted");
        Label author = new Label(translator.t("app.home.author"));
        author.getStyleClass().add("mt-muted");
        Label eyebrow=new Label("PRECISION WORKSPACE");eyebrow.getStyleClass().add("precision-eyebrow");
        identityBox.getChildren().addAll(eyebrow, title, tagline, new HBox(12,version,website));
        hero.getChildren().addAll(logo, identityBox);
        HBox.setHgrow(identityBox,Priority.ALWAYS);
        Canvas decor=new Canvas(132,98);var g=decor.getGraphicsContext2D();g.setFill(Color.web("#91b8f3",.24));for(int x=7;x<132;x+=9)for(int y=7;y<98;y+=9)g.fillOval(x,y,1.3,1.3);g.setStroke(Color.web("#91b8f3",.36));g.strokeOval(29,10,76,76);g.strokeOval(39,20,56,56);g.strokeLine(20,49,115,49);g.strokeLine(67,6,67,92);g.setFill(Color.web("#91b8f3",.7));g.fillOval(63,45,8,8);decor.setMouseTransparent(true);
        hero.getChildren().add(decor);hero.widthProperty().addListener((o,a,w)->{decor.setManaged(w.doubleValue()>640);decor.setVisible(w.doubleValue()>640);});

        VBox ready=new VBox(8); ready.getStyleClass().add("precision-home-section");
        for(ToolId id:List.of(ToolId.JSON,ToolId.ENCODE,ToolId.REGEX)) {
            Button entry=new Button(); entry.setAccessibleText(translator.t(ToolRegistry.require(id).titleKey()));
            Label name=new Label(translator.t(ToolRegistry.require(id).titleKey()));name.getStyleClass().add("precision-tool-title");Label detail=new Label(translator.t("precision.home."+id.id()));detail.getStyleClass().add("mt-muted");detail.setWrapText(false);VBox text=new VBox(3,name,detail);HBox.setHgrow(text,Priority.ALWAYS);
            Label chevron=new Label("›");chevron.getStyleClass().add("precision-eyebrow");HBox row=new HBox(12,new ToolGlyph(id),text,chevron);row.setAlignment(Pos.CENTER_LEFT);row.setMinHeight(36);row.setPrefHeight(36);row.setMaxHeight(40);entry.setGraphic(row);entry.setMinHeight(58);entry.setPrefHeight(58);entry.setMaxHeight(58); entry.getStyleClass().add("precision-tool-row");entry.setMaxWidth(Double.MAX_VALUE);entry.setOnAction(e->fireEvent(new ToolOpenEvent(id)));ready.getChildren().add(entry);
        }
        VBox aboutBody=new VBox(14);
        aboutBody.getChildren().addAll(
                section(translator.t("app.home.about.title"), about(translator)),
                section(translator.t("app.home.contributors.title"), contributors(translator)),
                section(translator.t("app.home.sponsor.title"), sponsor(translator)),
                section(translator.t("app.home.source.title"), links(
                        link("GitHub", () -> DesktopLinks.open("github")),
                        link("Gitee", () -> DesktopLinks.open("gitee"))
                )),
                section(translator.t("app.home.help.title"), link(translator.t("app.home.help.issue"), () -> DesktopLinks.open("issues"))),
                section(translator.t("app.home.otherWorks.title"), links(
                        work("WePush", translator.t("app.home.wePush.desc"), "wePush"),
                        work("MooInfo", translator.t("app.home.mooInfo.desc"), "mooInfo")
                ))
        );
        TitledPane aboutPane=new TitledPane(translator.t("app.home.about.title"),aboutBody);aboutPane.setExpanded(false);
        content.getChildren().addAll(hero,section(translator.t("precision.ready"),ready),aboutPane);
        VBox wrapper = new VBox(content);
        wrapper.setAlignment(Pos.TOP_CENTER);
        setContent(wrapper);
    }

    private static VBox about(Translator translator) {
        VBox box = new VBox(8);
        box.getChildren().addAll(
                paragraph(translator.t("app.home.about.line1")),
                paragraph(translator.t("app.home.about.lineDaily")),
                paragraph(translator.t("app.home.about.line2")),
                paragraph(translator.t("app.home.about.line2Note")),
                paragraph(translator.t("app.home.about.line3")),
                paragraph(translator.t("app.home.about.line4")),
                paragraph(translator.t("app.home.about.line5"))
        );
        return box;
    }

    private static VBox contributors(Translator translator) {
        FlowPane pane = new FlowPane(8, 8);
        for (String name : List.of("CassianFlorin", "felixcn", "felixnan168", "Lyp", "sunsence", "rememberber")) {
            String page = switch (name) {
                case "CassianFlorin" -> "contributorCassianFlorin";
                case "felixcn" -> "contributorFelixcn";
                case "felixnan168" -> "contributorFelixnan168";
                case "Lyp" -> "contributorLyp";
                case "sunsence" -> "contributorSunsence";
                default -> "contributorRememberber";
            };
            pane.getChildren().add(link(name, () -> DesktopLinks.open(page)));
        }
        Label thanks = new Label(translator.t("app.home.contributors.thanks"));
        thanks.getStyleClass().add("mt-muted");
        return new VBox(12, pane, thanks);
    }

    private static VBox sponsor(Translator translator) {
        ImageView qr = new ImageView(new Image(HomeView.class.getResource("/brand/wx-zanshang.jpg").toExternalForm()));
        qr.setFitWidth(180);
        qr.setPreserveRatio(true);
        Label prompt = paragraph(translator.t("app.home.sponsor.prompt"));
        Label tip = new Label(translator.t("app.home.sponsor.tip"));
        tip.getStyleClass().add("mt-muted");
        return new VBox(12, prompt, qr, tip);
    }

    private static VBox section(String title, javafx.scene.Node body) {
        Label heading = new Label(title);
        heading.getStyleClass().add("mt-section-title");
        return new VBox(10, heading, body);
    }

    private static VBox links(Hyperlink... items) {
        return new VBox(6, items);
    }

    private static Label paragraph(String text) {
        Label label = new Label(text);
        label.setWrapText(true);
        return label;
    }

    private static Hyperlink link(String text, Runnable action) {
        Hyperlink link = new Hyperlink(text);
        link.setOnAction(event -> action.run());
        return link;
    }

    private static Hyperlink work(String name, String description, String pageId) {
        Hyperlink link = new Hyperlink(name + " — " + description);
        link.setOnAction(event -> DesktopLinks.open(pageId));
        return link;
    }
}
