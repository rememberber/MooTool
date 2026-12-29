import AppKit
import SwiftUI

/// A genuine AppKit drawing callback inside the candidate's real Workbench.
/// A nonzero ordered, non-minimized window is required; a constructed or hidden view is not
/// sufficient. This view is used only for the locked trial and isolated startup benchmark.
struct NativeTrialPaintProbe: NSViewRepresentable {
    let onPaint: () -> Void
    func makeNSView(context: Context) -> Probe {
        Probe(onPaint: onPaint)
    }
    func updateNSView(_ nsView: Probe, context: Context) {
        nsView.onPaint = onPaint
        if !nsView.reported { nsView.needsDisplay = true }
    }
    final class Probe: NSView {
        var onPaint: () -> Void
        var reported = false
        private var visibilityTimer: Timer?
        init(onPaint: @escaping () -> Void) {
            self.onPaint = onPaint
            super.init(frame: .zero)
        }
        required init?(coder: NSCoder) { nil }
        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            visibilityTimer?.invalidate(); visibilityTimer=nil
            guard window != nil, !reported else{return}
            needsDisplay = true
            // SwiftUI may initially construct the window before it is ordered in.
            // Ask AppKit for another real display pass when it is visible;
            // never report readiness just from the timer or frame dimensions.
            visibilityTimer=Timer.scheduledTimer(withTimeInterval:0.15,repeats:true){[weak self] _ in
                DispatchQueue.main.async{[weak self] in
                    guard let self,!self.reported else{return}
                    if let window=self.window,window.isVisible,!window.isMiniaturized{
                        self.needsDisplay=true
                        self.displayIfNeeded()
                    }
                }
            }
        }
        deinit { visibilityTimer?.invalidate() }
        override func draw(_ dirtyRect: NSRect) {
            super.draw(dirtyRect)
            guard !reported, bounds.width > 0, bounds.height > 0 else { return }
            NSColor.controlAccentColor.setFill()
            NSBezierPath(ovalIn: bounds).fill()
            DispatchQueue.main.async { [weak self] in
                guard let self, !self.reported, let window = self.window,
                      window.isVisible, !window.isMiniaturized,
                      window.frame.width >= 500, window.frame.height >= 400,
                      !self.isHiddenOrHasHiddenAncestor, self.bounds.width > 0,
                      self.bounds.height > 0 else { return }
                self.reported = true
                self.visibilityTimer?.invalidate();self.visibilityTimer=nil
                self.onPaint()
            }
        }
    }
}
