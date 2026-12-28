/** Synthetic image fixtures shared by regression tests; not used at runtime. */
import { PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFString, degrees, rgb, pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject } from 'pdf-lib'
import { encode } from 'jpeg-js'
const name=PDFName.of
export async function createCompressionFixture(options:{width?:number;height?:number;flate?:boolean;transparent?:boolean;transparentSize?:number;shared?:boolean}={}) {
  const width=options.width??1200,height=options.height??900
  let seed=23
  const pixels=new Uint8Array(width*height*4)
  for(let i=0;i<pixels.length;i+=4){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0
    pixels[i]=seed>>>24; pixels[i+1]=((i>>>2)%width+seed%41)&255; pixels[i+2]=(Math.floor(i/4/width)+seed%61)&255;pixels[i+3]=255
  }
  const doc=await PDFDocument.create({updateMetadata:false})
  const page=doc.addPage([360,500])
  page.setCropBox(4,5,345,478)
  page.setRotation(degrees(90))
  page.drawText('Synthetic searchable note',{x:20,y:450,size:16})
  page.drawRectangle({x:12,y:12,width:50,height:40,color:rgb(.1,.2,.8)})
  let imageRef
  if(options.flate){
    const rgbPixels=new Uint8Array(width*height*3)
    for(let i=0,j=0;i<pixels.length;i+=4,j+=3) rgbPixels.set(pixels.subarray(i,i+3),j)
    imageRef=doc.context.register(doc.context.flateStream(rgbPixels,{Type:'XObject',Subtype:'Image',Width:width,Height:height,ColorSpace:'DeviceRGB',BitsPerComponent:8}))
  }else{
    imageRef=(await doc.embedJpg(encode({width,height,data:pixels},96).data)).ref
  }
  // Explicit page resources and placement, without drawing a rasterized page.
  const key=page.node.newXObject('Scan',imageRef)
  page.pushOperators(pushGraphicsState(),concatTransformationMatrix(180,0,0,135,40,150),drawObject(key),popGraphicsState())
  if(options.shared){
    const second=doc.addPage([612,792]),secondKey=second.node.newXObject('Scan',imageRef)
    second.pushOperators(pushGraphicsState(),concatTransformationMatrix(360,0,0,270,20,40),drawObject(secondKey),popGraphicsState())
  }
  if(options.transparent){
    const size=options.transparentSize??2
    const alpha=new Uint8Array(size*size), color=new Uint8Array(size*size*3)
    for(let i=0;i<alpha.length;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;alpha[i]=seed>>>24;color[i*3]=seed&255;color[i*3+1]=(seed>>>8)&255;color[i*3+2]=(seed>>>16)&255}
    const mask=doc.context.register(doc.context.flateStream(alpha,{Type:'XObject',Subtype:'Image',Width:size,Height:size,ColorSpace:'DeviceGray',BitsPerComponent:8}))
    const rgba=doc.context.register(doc.context.flateStream(color,{Type:'XObject',Subtype:'Image',Width:size,Height:size,ColorSpace:'DeviceRGB',BitsPerComponent:8,SMask:mask}))
    const maskKey=page.node.newXObject('Alpha',rgba)
    page.pushOperators(pushGraphicsState(),concatTransformationMatrix(50,0,0,50,100,20),drawObject(maskKey),popGraphicsState())
  }
  const outlines=doc.context.obj({Type:'Outlines',Count:1})
  const root=doc.context.register(outlines)
  const title=doc.context.obj({Title:PDFString.of('Synthetic bookmark'),Parent:root,Dest:[page.ref,'Fit']})
  const bookmark=doc.context.register(title)
  outlines.set(name('First'),bookmark);outlines.set(name('Last'),bookmark);doc.catalog.set(name('Outlines'),root)
  return {bytes:await doc.save({useObjectStreams:false,updateFieldAppearances:false}),imageRef}
}
export function images(doc:PDFDocument) {
  return doc.context.enumerateIndirectObjects().flatMap(([ref,obj])=>obj instanceof PDFRawStream&&obj.dict.lookup(name('Subtype'))===name('Image')?[{
    ref:ref.toString(),width:(obj.dict.lookup(name('Width')) as PDFNumber).asNumber(),
    height:(obj.dict.lookup(name('Height')) as PDFNumber).asNumber(),bytes:Buffer.from(obj.contents),
    filter:obj.dict.lookup(name('Filter'))?.toString(),mask:obj.dict.get(name('SMask'))?.toString()
  }]:[])
}
