package com.rememberber.mootool.nextfx.ui.shell;
import com.rememberber.mootool.nextfx.domain.ToolId;
import javafx.event.Event;
import javafx.event.EventType;
public final class ToolOpenEvent extends Event {
    public static final EventType<ToolOpenEvent> OPEN = new EventType<>(Event.ANY,"PRECISION_TOOL_OPEN");
    private final ToolId tool;
    public ToolOpenEvent(ToolId tool) { super(OPEN); this.tool=tool; }
    public ToolId tool(){return tool;}
}
