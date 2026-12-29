import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import { mkdir,mkdtemp,readFile,readdir,rm,writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PDFDocument } from 'pdf-lib'
import { createCompressionFixture } from '../../electron/main/pdfCompressFixture'

test('compresses local PDF batch to target, compares actual pages, retains original files and reports unsupported and missed targets', async ({},info) => {
  test.setTimeout(120_000)
  const root=await mkdtemp(join(tmpdir(),'mootool-pdf-compress-e2e-'))
  let app:ElectronApplication|undefined
  try {
    const first=await createCompressionFixture({width:1000,height:800,shared:true,transparent:true})
    const second=await createCompressionFixture({width:900,height:750,flate:true,transparent:true,transparentSize:128})
    await mkdir(join(root,'one'));await mkdir(join(root,'two'));await mkdir(join(root,'output'))
    const sourceOne=join(root,'one','scan.pdf'),sourceTwo=join(root,'two','scan.pdf')
    const existing=join(root,'output','scan_compressed.pdf')
    const invalid=join(root,'invalid.pdf')
    const sentinel=Buffer.from('existing destination, do not touch')
    await writeFile(sourceOne,first.bytes);await writeFile(sourceTwo,second.bytes);await writeFile(existing,sentinel);await writeFile(invalid,'not PDF')
    const instance=app=await electron.launch({args:['.',`--user-data-dir=${join(root,'user')}`],cwd:process.cwd(),
      env:{...process.env,NODE_ENV:'test',MOOTOOL_TOOL_VIEWS:'0',HOME:root,USERPROFILE:root}})
    const page=await app.firstWindow()
    await page.evaluate(()=>window.mootool.updateSettings({general:{autoCheckUpdates:false,autoDownloadUpdates:false,legacyMigrationHintDismissed:true,language:'zh-CN'}}))
    await app.evaluate(({dialog},input)=>{
      dialog.showOpenDialog=async (...args:unknown[])=>{
        const options=args.at(-1) as Electron.OpenDialogOptions
        return {canceled:false,filePaths:options.properties?.includes('openDirectory')?[input.output]:input.paths}
      }
    },{paths:[sourceOne,sourceTwo,invalid],output:join(root,'output')})
    await page.locator('.tool-button').filter({hasText:'PDF'}).click()
    await page.getByRole('tab',{name:'压缩 PDF'}).click()
    const start=page.getByRole('button',{name:'开始压缩',exact:true})
    await expect(start).toBeDisabled()
    await page.getByRole('button',{name:'选择 PDF 文件',exact:true}).click()
    await expect(page.locator('.pdf-compression-table tbody tr')).toHaveCount(3)
    await expect(page.locator('.pdf-compression-table tbody tr').filter({hasText:'invalid.pdf'})).toContainText('无效或无法读取的 PDF')
    const mode=page.getByRole('combobox',{name:'压缩方式'})
    for(const value of ['light','standard','strong']){await mode.selectOption(value);await expect(start).toBeEnabled()}
    await mode.selectOption('custom')
    await page.getByRole('spinbutton',{name:'图片最大 DPI'}).fill('700')
    await expect(start).toBeDisabled()
    await page.getByRole('spinbutton',{name:'图片最大 DPI'}).fill('150')
    await page.getByRole('spinbutton',{name:'JPEG 质量'}).fill('75')
    await expect(start).toBeEnabled()
    await mode.selectOption('target')
    await page.getByRole('spinbutton',{name:'每个文件目标大小'}).fill('0.12')
    await start.click()
    await expect(page.locator('.pdf-operation-summary')).toContainText('已输出 2 个压缩文件',{timeout:90_000})
    await expect(page.getByRole('button',{name:'前后对比 scan.pdf'})).toHaveCount(2)
    expect(await readFile(existing)).toEqual(sentinel)
    expect(await readFile(sourceOne)).toEqual(Buffer.from(first.bytes))
    expect(await readFile(sourceTwo)).toEqual(Buffer.from(second.bytes))
    const outputs=(await readdir(join(root,'output'))).filter(name=>name!=='scan_compressed.pdf')
    expect(outputs).toHaveLength(2)
    for(const output of outputs){
      const bytes=await readFile(join(root,'output',output))
      expect(bytes.length).toBeLessThanOrEqual(Math.floor(.12*1_000_000))
      expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThanOrEqual(1)
    }

    await page.getByRole('button',{name:'前后对比 scan.pdf'}).first().click()
    const preview=page.getByRole('dialog',{name:'前后对比'})
    await expect(preview).toBeVisible()
    const canvases=preview.locator('canvas[data-rendered="true"][data-page="1"]')
    await expect(canvases).toHaveCount(2,{timeout:30_000})
    await page.screenshot({path:info.outputPath('compression-comparison.png'),animations:'disabled'})
    await preview.getByRole('button',{name:'›',exact:true}).click()
    await expect(preview.locator('canvas[data-rendered="true"][data-page="2"]')).toHaveCount(2,{timeout:30_000})
    await preview.getByRole('button',{name:'关闭 前后对比',exact:true}).click()

    // Compare an achieved target against a deliberately impossible one.
    const rows=page.locator('.pdf-compression-table tbody tr')
    await rows.nth(0).getByRole('checkbox').uncheck()
    await page.getByRole('spinbutton',{name:'每个文件目标大小'}).fill('0.01')
    await start.click()
    await expect(rows.nth(1)).toContainText('未达目标，已保存最小候选',{timeout:90_000})
    expect(await readFile(existing)).toEqual(sentinel)
    expect(await readFile(sourceTwo)).toEqual(Buffer.from(second.bytes))
    await page.evaluate(()=>window.mootool.updateSettings({appearance:{theme:'dark'}}))
    await expect(page.locator('html')).toHaveAttribute('data-theme','dark')
    await page.screenshot({path:info.outputPath('compression-dark.png'),animations:'disabled'})
    await page.evaluate(()=>window.mootool.updateSettings({general:{language:'en-US'}}))
    await expect(page.getByRole('tab',{name:'Compress PDF'})).toBeVisible()
    await page.evaluate(()=>window.mootool.updateSettings({general:{language:'ja-JP'}}))
    await expect(page.getByRole('tab',{name:'PDF 圧縮'})).toBeVisible()
    // Forged source token is rejected before opening a destination picker.
    await expect(page.evaluate(()=>window.mootool.compressPdfFiles({tokens:['forged'],settings:{mode:'target',targetMB:5,dpi:180,quality:80}},crypto.randomUUID()))).rejects.toThrow()
  } finally {await app?.close();await rm(root,{recursive:true,force:true})}
})

test('native docked PDF compress tool cancels a worker before publishing and can retry', async()=>{
  test.setTimeout(120_000)
  const root=await mkdtemp(join(tmpdir(),'mootool-pdf-native-compress-'))
  let app:ElectronApplication|undefined
  try{
    const fixture=await createCompressionFixture({width:1800,height:1400,transparent:true,transparentSize:128})
    const input=join(root,'fixture.pdf'),out=join(root,'result')
    await mkdir(out);await writeFile(input,fixture.bytes)
    const instance=app=await electron.launch({args:['.',`--user-data-dir=${join(root,'user')}`],cwd:process.cwd(),
      env:{...process.env,NODE_ENV:'test',MOOTOOL_TOOL_VIEWS:'1',HOME:root,USERPROFILE:root}})
    const page=await app.firstWindow()
    await page.evaluate(()=>window.mootool.updateSettings({general:{language:'zh-CN',autoCheckUpdates:false,autoDownloadUpdates:false}}))
    await app.evaluate(({dialog},input)=>{
      dialog.showOpenDialog=async (...args:unknown[])=>{
        const options=args.at(-1) as Electron.OpenDialogOptions
        return {canceled:false,filePaths:options.properties?.includes('openDirectory')?[input.out]:[input.input]}
      }
    },{input,out})
    await page.locator('.tool-button').filter({hasText:'PDF'}).click()
    const tool=(script:string)=>instance.evaluate(({webContents},script)=>{
      const contents=webContents.getAllWebContents().find(item=>item.getURL().includes('toolId=pdf'))
      return contents?.executeJavaScript(script)??null
    },script)
    await expect.poll(()=>tool('Boolean(document.querySelector(".pdf-workspace"))')).toBe(true)
    await tool('Array.from(document.querySelectorAll("[role=tab]")).find(item=>item.textContent==="压缩 PDF").click()')
    await tool('Array.from(document.querySelectorAll("button")).find(item=>item.textContent.includes("选择 PDF 文件")).click()')
    await expect.poll(()=>tool('document.querySelectorAll(".pdf-compression-table tbody tr").length')).toBe(1)
    const setValue=`(() => {const input=document.querySelector('.pdf-compression-options input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'0.01'); input.dispatchEvent(new Event('input',{bubbles:true}));})()`
    await tool(setValue)
    await expect.poll(()=>tool('document.querySelector(".pdf-compression-options input")?.getAttribute("value")')).toBe('0.01')
    await tool('Array.from(document.querySelectorAll("button")).find(item=>item.textContent==="开始压缩").click()')
    await expect.poll(()=>tool('Boolean(document.querySelector(".pdf-output-strip[role=status] progress")) && !document.querySelector(".pdf-output-strip[role=status] button").disabled')).toBe(true)
    await tool('Array.from(document.querySelectorAll(".pdf-output-strip button")).find(item=>item.textContent==="取消").click()')
    try {
      await expect.poll(()=>tool('document.querySelector(".pdf-operation-summary")?.textContent ?? ""'),{timeout:20_000}).toContain('取消')
    } catch(error) {
      console.info('Cancellation diagnostics',await tool(`(() => ({
        status:document.querySelector('.pdf-output-strip[role=status]')?.textContent,
        button:document.querySelector('.pdf-output-strip[role=status] button')?.textContent,
        disabled:document.querySelector('.pdf-output-strip[role=status] button')?.disabled,
        summary:document.querySelector('.pdf-operation-summary')?.textContent
      }))()`),{outputCount:(await readdir(out)).length})
      throw error
    }
    expect(await readdir(out)).toEqual([])
    expect(await readFile(input)).toEqual(Buffer.from(fixture.bytes))
    await tool('Array.from(document.querySelectorAll("button")).find(item=>item.textContent==="开始压缩").click()')
    await expect.poll(()=>tool('document.querySelector(".pdf-operation-summary")?.textContent'),{timeout:90_000}).toContain('已输出 1 个压缩文件')
    expect((await readdir(out)).filter(name=>name.endsWith('.pdf'))).toHaveLength(1)
  }finally{await app?.close();await rm(root,{recursive:true,force:true})}
})
