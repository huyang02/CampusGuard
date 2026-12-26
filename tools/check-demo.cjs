// Each width runs in a fresh browser context. Never reset a developer's WeChat data.
const {chromium}=require('../.vendor/browser/node_modules/playwright-core')
const {pathToFileURL}=require('node:url')
const path=require('node:path')
const assert=require('node:assert/strict')
async function run(){
  const browser=await chromium.launch({channel:'chrome'})
  try{
    for(const width of [320,375,430]){
      const p=await browser.newPage({viewport:{width,height:width===320?620:850},reducedMotion:'reduce'})
      p.setDefaultTimeout(5000)
      const errors=[]
      p.on('pageerror',err=>errors.push(err.message))
      const find=(tap,extra='')=>p.locator('[data-tap="'+tap+'"]'+extra+':visible').first()
      const tap=(name,extra)=>find(name,extra).click()
      const tab=n=>tap('switchTab','.nav[data-tab="'+n+'"]')
      const role=async name=>{
        await tab(3);await tap('changeRole');await tap('choose','[data-id='+name+']')
      }
      const check=async name=>{
        assert.equal(await p.evaluate(()=>current.url.split('/')[2]),name)
        assert.ok(await p.locator('main').evaluate(m=>m.scrollWidth<=m.clientWidth),name+' width')
        assert.deepEqual(errors,[])
      }
      const note=value=>p.locator('textarea:visible').fill(value)
      const act=action=>tap('act','[data-action="'+action+'"]')
      const order=async()=>{await tab(1);await tap('order');await check('order')}
      const choose=(id,val)=>tap('choose','[data-id="'+id+'"][data-val="'+val+'"]')
      const back=()=>p.locator('header b').click()
      await p.goto(pathToFileURL(path.resolve('design/玻璃导航预览.html')).href)
      await check('home')
      await p.screenshot({path:'.vendor/roles-'+width+'.png'})
      await tap('choose','[data-id=inspect]')
      await p.screenshot({path:'.vendor/demo-inspect-'+width+'.png'})
      await tap('start');await check('inspection')
      await tap('wrong')
      assert.match(await p.evaluate(()=>current.p.data.error),/不匹配/)
      await tap('scan');await tap('submit')
      assert.match(await p.evaluate(()=>current.p.data.error),/两项/)
      await choose('a',2);await choose('b',1)
      await note('通道堆物，演示检查');await tap('example')
      await tap('viewPhoto');await p.locator('dialog button').click()
      await back();await tap('point','[data-id="0"]')
      assert.equal(await p.locator('textarea:visible').inputValue(),'通道堆物，演示检查')
      await tap('submit');await check('result')
      await tap('order');await check('order');await back();await check('result')
      for(let i=1;i<=2;i++){
        await tap('next');await tap('match')
        await choose('a',1);await choose('b',1);await tap('submit');await check('result')
      }
      assert.equal(await find('next').count(),0)
      await tap('back')
      await role('admin');await tab(2);await tap('markAll')
      await tap('order');await act('assign');await tap('list')
      for(const again of [false,true]){
        await role('repair');await order()
        await act('repair')
        assert.match(await p.evaluate(()=>current.p.data.error),/说明/)
        await note('清理完成');await tap('example');await act('repair');await tap('list')
        await role('admin');await order()
        if(again)await act('close')
        else{
          await act('reject')
          assert.match(await p.evaluate(()=>current.p.data.error),/原因/)
          await note('请补充照片');await act('reject')
        }
        await tap('list')
      }
      await tap('filter','[data-idx="2"]')
      assert.equal(await find('order').count(),1)
      await tap('filter','[data-idx="1"]')
      assert.equal(await find('order').count(),0)
      await role('student');await tap('report');await check('report')
      await tap('submit')
      assert.match(await p.evaluate(()=>current.p.data.error),/位置/)
      await tap('select','[data-field=id][data-value="2"]')
      await tap('select','[data-field=kind][data-value="1"]')
      await note('示例设备异常');await tap('example');await tap('submit')
      await check('order');await tap('list');await tab(3)
      p.once('dialog',d=>d.dismiss());await tap('reset')
      assert.equal(await p.evaluate(()=>current.p.data.role),'student')
      p.once('dialog',d=>d.accept());await tap('reset')
      await tap('choose','[data-id=sample]')
      assert.equal(await p.evaluate(()=>current.p.data.role),'admin')
      await check('home')
      console.log('PASS demo home, scan, draft, photo, result, assign, repair, reject, close, report, reset',width)
      await p.close()
    }
  }finally{await browser.close()}
}
run().catch(err=>{console.error(err);process.exitCode=1})
