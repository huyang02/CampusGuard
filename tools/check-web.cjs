const {chromium}=require('../.vendor/browser/node_modules/playwright-core')
const assert=require('node:assert/strict')

module.exports=async function checkWeb(url,password,run){
  const browser=await chromium.launch({channel:'chrome'})
  try{
    for(const width of [1440,1024,390]){
      const errors=[]
      const page=await browser.newPage({viewport:{width,height:880},timezoneId:'Asia/Shanghai'})
      page.setDefaultTimeout(7000)
      page.on('pageerror',e=>errors.push(e.message))
      page.on('console',m=>{if(m.type()==='warning')errors.push(m.text().slice(0,100))})
      await page.clock.setFixedTime(new Date('2026-12-22T01:00:00Z'))
      await page.goto(url+'/admin/index.html')
      await page.fill('#username','reviewer')
      await page.fill('#password',password)
      await page.click('button[type=submit]')
      await page.waitForSelector('aside details')
      assert.equal(await page.locator('.task').count(),4)
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
      await page.getByText('#300',{exact:false}).first().click()
      await page.waitForSelector('aside details:nth-of-type(3)')
      assert.match(await page.locator('aside').innerText(),/贺明/)
      await page.locator('summary').first().click()
      await page.screenshot({path:'.vendor/web-live-'+width+'.png',fullPage:true})
      await page.getByRole('button',{name:'下一周'}).click()
      await page.getByText('当前条件下没有班次').waitFor()
      assert.equal(await page.locator('aside details').count(),0)
      await page.getByRole('button',{name:'本周'}).click()
      await page.waitForSelector('.task')
      await page.locator('.el-select').last().click()
      await page.locator('.el-select-dropdown__item:visible').filter({hasText:'已完成'}).first().click()
      await page.getByText('共 2 班').waitFor()
      await page.reload()
      await page.waitForSelector('aside details')
      if(width===1024){
        run("UPDATE sys_menu SET status='1' WHERE menu_id=2001")
        try{
          await page.getByRole('button',{name:'刷新'}).click()
          await page.waitForSelector('#username')
          assert.equal(await page.locator('aside').count(),0)
        }finally{
          run("UPDATE sys_menu SET status='0' WHERE menu_id=2001")
        }
      }else{
        await Promise.all([page.waitForResponse(r=>r.url().endsWith('/sessions/logout') && r.status()===204),
          page.getByRole('button',{name:'退出登录'}).click()])
        await page.reload()
        await page.waitForSelector('#username')
      }
      assert.deepEqual(errors,[])
      await page.close()
      console.log('PASS real web login, task filters, detail, reload, logout/revocation',width)
    }
  }finally{await browser.close()}
}
