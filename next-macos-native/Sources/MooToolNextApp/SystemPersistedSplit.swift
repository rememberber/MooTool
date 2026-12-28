import SwiftUI
import AppKit
import MooToolNextCore

/// Real AppKit NSSplitView for developer workspaces. Preserves the existing
/// width slots without drawing or handling a replacement divider in SwiftUI.
struct SystemPersistedSplit<Leading:View,Trailing:View>:View{
    @Environment(AppStore.self) private var store
    @Environment(\.appLanguage) private var language
    @Environment(\.locale) private var locale
    @Environment(\.colorScheme) private var colorScheme
    let toolID:String
    var paneIndex=0
    var defaultLeading:CGFloat
    var minLeading:CGFloat
    var maxLeading:CGFloat
    var minTrailing:CGFloat?=nil
    var persistsTrailing=false
    @ViewBuilder var leading:()->Leading
    @ViewBuilder var trailing:()->Trailing
    var body:some View{
        GeometryReader{geometry in
            let available=max(0,geometry.size.width-1)
            let minimum=min(minLeading,available/2)
            let trailingMinimum=min(minTrailing ?? minLeading,available-minimum)
            let maximum=max(minimum,min(maxLeading,available-trailingMinimum))
            let desired=persistsTrailing
                ? available-store.paneWidth(toolID:toolID,index:paneIndex,default:max(0,available-defaultLeading),min:available-maximum,max:available-minimum)
                : store.paneWidth(toolID:toolID,index:paneIndex,default:defaultLeading,min:minimum,max:maximum)
            NativeDeveloperSplit(
                identity:toolID+"."+String(paneIndex),
                desired:desired,minimum:minimum,maximum:maximum,leading:AnyView(leading().environment(store).environment(\.appLanguage,language).environment(\.locale,locale).environment(\.colorScheme,colorScheme)),
                trailing:AnyView(trailing().environment(store).environment(\.appLanguage,language).environment(\.locale,locale).environment(\.colorScheme,colorScheme))
            ){width in
                let saved=persistsTrailing ? available-width:width
                if available>0{store.setPaneWidth(toolID:toolID,index:paneIndex,value:saved,slots:2)}
            }
        }
    }
}
private struct NativeDeveloperSplit:NSViewRepresentable{
    let identity:String
    let desired:CGFloat
    let minimum:CGFloat
    let maximum:CGFloat
    let leading:AnyView
    let trailing:AnyView
    let resized:(CGFloat)->Void
    func makeCoordinator()->Coordinator{Coordinator(self)}
    func makeNSView(context:Context)->NSSplitView{
        let view=DeveloperSplitView()
        view.isVertical=true;view.dividerStyle = .thin
        view.identifier=NSUserInterfaceItemIdentifier("system.split."+identity)
        view.delegate=context.coordinator
        let first=NSHostingView(rootView:leading),second=NSHostingView(rootView:trailing)
        view.addArrangedSubview(first);view.addArrangedSubview(second)
        context.coordinator.first=first;context.coordinator.second=second
        view.didLayout={[weak coordinator=context.coordinator,weak view] in
            guard let coordinator,let view else{return};coordinator.apply(view)
        }
        view.didDrag={[weak coordinator=context.coordinator,weak view] in
            guard let coordinator,let view else{return};coordinator.userResized(view)
        }
        return view
    }
    func updateNSView(_ view:NSSplitView,context:Context){
        let c=context.coordinator;c.parent=self
        // Stable hosting views retain the actual editor identity and undo stack.
        c.first?.rootView=leading;c.second?.rootView=trailing
        c.apply(view)
    }
    @MainActor final class Coordinator:NSObject,NSSplitViewDelegate{
        var parent:NativeDeveloperSplit
        weak var first:NSHostingView<AnyView>?
        weak var second:NSHostingView<AnyView>?
        var applying=false
        init(_ parent:NativeDeveloperSplit){self.parent=parent}
        func apply(_ split:NSSplitView){
            guard !applying,let first,split.bounds.width>2,(split as? DeveloperSplitView)?.dragging != true else{return}
            let available=max(0,split.bounds.width-split.dividerThickness)
            let minWidth=min(parent.minimum,available/2),maxWidth=max(minWidth,min(parent.maximum,available))
            let target=min(max(parent.desired,minWidth),maxWidth)
            guard abs(first.frame.width-target)>0.75 else{return}
            applying=true;split.setPosition(target,ofDividerAt:0);applying=false
        }
        func userResized(_ split:NSSplitView){
            guard !applying,let first,split.bounds.width>2 else{return}
            let value=first.frame.width
            if abs(value-parent.desired)>0.75{parent.resized(value)}
        }
        func splitView(_ splitView:NSSplitView,constrainMinCoordinate proposedMinimumPosition:CGFloat,ofSubviewAt dividerIndex:Int)->CGFloat{
            max(proposedMinimumPosition,min(parent.minimum,splitView.bounds.width/2))
        }
        func splitView(_ splitView:NSSplitView,constrainMaxCoordinate proposedMaximumPosition:CGFloat,ofSubviewAt dividerIndex:Int)->CGFloat{
            min(proposedMaximumPosition,max(parent.minimum,parent.maximum))
        }
        func splitView(_ splitView:NSSplitView,canCollapseSubview subview:NSView)->Bool{false}
    }
    private final class DeveloperSplitView:NSSplitView{
        var didLayout:(()->Void)?
        var didDrag:(()->Void)?
        var dragging=false
        override func layout(){super.layout();didLayout?()}
        override func mouseDown(with event:NSEvent){
            dragging=true;super.mouseDown(with:event);dragging=false;didDrag?()
        }
    }
}
