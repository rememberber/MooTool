package com.rememberber.mootool.nextfx.ui.shell;

import com.rememberber.mootool.nextfx.domain.ToolId;
import javafx.scene.layout.StackPane;
import javafx.scene.shape.SVGPath;

public final class ToolGlyph extends StackPane {
    public ToolGlyph(ToolId id) {
        SVGPath path = new SVGPath();
        path.setContent(switch (id) {
            case MOOTOOL -> "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z";
            case QUICK_NOTE -> "M5 3h14v18H5z M8 8h8 M8 12h8 M8 16h5";
            case TEXT_DIFF -> "M3 6h14l-3-3 M17 6l-3 3 M21 18H7l3-3 M7 18l3 3";
            case REFORMAT -> "M4 4h16 M4 9h12 M4 14h16 M4 19h9";
            case JSON -> "M9 3H7Q5 3 5 6v3Q5 12 2 12Q5 12 5 15v3Q5 21 7 21h2 M15 3h2Q19 3 19 6v3Q19 12 22 12Q19 12 19 15v3Q19 21 17 21h-2";
            case JAVA -> "M7 6l-5 6 5 6 M17 6l5 6-5 6 M14 4l-4 16";
            case YML_PROPERTIES -> "M4 5h16 M4 12h16 M4 19h16 M8 2v6 M16 9v6 M11 16v6";
            case PROTOBUF -> "M12 2l9 5v10l-9 5-9-5V7z M3 7l9 5 9-5 M12 12v10";
            case VARIABLES -> "M5 4h14v16H5z M8 8l4 4-4 4 M13 16h3";
            case HTTP -> "M3 5h18v14H3z M3 9h18 M8 14h8 M13 11l3 3-3 3";
            case HOST -> "M3 4h18v6H3z M3 14h18v6H3z M6 7h1 M6 17h1 M15 7h3 M15 17h3";
            case NET -> "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18 M3 12h18 M12 3c-5 5-5 13 0 18 M12 3c5 5 5 13 0 18";
            case UA_PARSE -> "M3 4h18v16H3z M3 8h18 M7 13h10 M7 16h6";
            case ENCODE -> "M3 7h17l-4-4 M20 7l-4 4 M21 17H4l4-4 M4 17l4 4";
            case CRYPTO -> "M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3 M12 14v3";
            case REGEX -> "M3 17h18 M8 7v8 M4 9l8 4 M4 13l8-4 M17 12h1";
            case CRON -> "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18 M12 7v6l4 2";
            case QR_CODE -> "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h3v3h4v4h-7z";
            case TIME_CONVERT -> "M4 9h16l-3-3 M20 9l-3 3 M20 15H4l3 3 M4 15l3-3 M12 3v2 M12 19v2";
            case MESSAGE_BOARD -> "M3 4h18v14H9l-4 3v-3H3z M7 9h10 M7 13h7";
            case TRANSLATION -> "M3 5h12 M9 2v3 M5 5q2 8 10 11 M13 5q-2 8-10 11 M15 21l4-10 4 10 M16 18h6";
            case CALCULATOR -> "M5 3h14v18H5z M8 7h8 M8 12h2 M14 12h2 M8 16h2 M14 16h2";
            case COLOR_BOARD -> "M12 3a9 9 0 0 0 0 18h2q2 0 2-2t2-2q3 0 3-5a9 9 0 0 0-9-9 M7 10h1 M12 6h1 M16 9h1 M8 15h1";
            case IMAGE -> "M3 4h18v16H3z M4 17l6-6 4 4 3-3 4 5 M15 8h1";
            case PDF -> "M5 3h9l5 5v13H5z M14 3v5h5 M8 12h8 M8 16h8";
            case HARDWARE -> "M5 5h14v14H5z M9 9h6v6H9z M8 2v3 M16 2v3 M8 19v3 M16 19v3 M2 8h3 M19 8h3 M2 16h3 M19 16h3";
        });
        path.getStyleClass().add("precision-glyph");
        path.setScaleX(.76); path.setScaleY(.76);
        setMinSize(20,20); setPrefSize(20,20); setMaxSize(20,20);
        getChildren().add(path);
    }
}
