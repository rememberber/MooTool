package com.rememberber.mootool.next.compose.editor

import java.awt.Color
import java.awt.Dimension
import java.awt.Graphics
import java.awt.Graphics2D
import java.awt.Rectangle
import java.awt.RenderingHints
import javax.swing.JButton
import javax.swing.JComponent
import javax.swing.JScrollBar
import javax.swing.plaf.basic.BasicScrollBarUI

/** Local editor scrollbar only. No global Swing look-and-feel or user OS changes. */
internal class PrecisionScrollBarUI(private val track:Color,private val ink:Color):BasicScrollBarUI(){
    private val thumb=Color((track.red*.55+ink.red*.45).toInt(),(track.green*.55+ink.green*.45).toInt(),(track.blue*.55+ink.blue*.45).toInt())
    override fun getPreferredSize(c:JComponent)=if((c as JScrollBar).orientation==JScrollBar.VERTICAL) Dimension(10,50) else Dimension(50,10)
    private fun zeroButton()=JButton().apply {preferredSize=Dimension(0,0);minimumSize=Dimension(0,0);maximumSize=Dimension(0,0);isFocusable=false;isOpaque=false;isBorderPainted=false}
    override fun createDecreaseButton(orientation:Int):JButton=zeroButton()
    override fun createIncreaseButton(orientation:Int):JButton=zeroButton()
    override fun paintTrack(g:Graphics,c:JComponent,bounds:Rectangle){g.color=track;g.fillRect(bounds.x,bounds.y,bounds.width,bounds.height)}
    override fun paintThumb(g:Graphics,c:JComponent,bounds:Rectangle){if(bounds.isEmpty||!c.isEnabled)return;val graphics=g.create() as Graphics2D;try{graphics.setRenderingHint(RenderingHints.KEY_ANTIALIASING,RenderingHints.VALUE_ANTIALIAS_ON);graphics.color=thumb;graphics.fillRoundRect(bounds.x+2,bounds.y+2,(bounds.width-4).coerceAtLeast(1),(bounds.height-4).coerceAtLeast(1),6,6)}finally{graphics.dispose()}}
    fun matches(background:Color,foreground:Color)=track==background&&ink==foreground
}
