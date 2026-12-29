const test=require('node:test')
const assert=require('node:assert/strict')
const inbox=require('../miniprogram/api/inbox')

const event=dataset=>({currentTarget:{dataset}})
const visit=id=>event({id:String(id)})
const filter=value=>event({filter:value})
const result={items:Array.from({length:20},(_,i)=>({
  id:String(i+1),targetId:String(30+i),targetType:'order',scope:'mine',
  title:'收到整改工单，请查看期限',createdAt:'2026-12-24T06:12:00.000000Z',read:i>0
})),unreadCount:1,total:42}
const order={code:'CG-30',pointName:'综合楼',status:'review'}
function pending(){
  let resolve,reject
  const promise=new Promise((ok,fail)=>{resolve=ok;reject=fail})
  return {promise,resolve,reject}
}
async function setup(t){
  global.wx={}
  t.after(()=>delete global.wx)
  const calls=[],patches=[]
  const page={
    ...inbox((path,token,body)=>{
      calls.push({path,token,body})
      return page.respond(path,token,body)
    }),
    respond:async path=>path.startsWith('/notices?')?result:order,
    session:'a',data:{},
    setData(patch){
      patches.push(structuredClone(patch))
      for(const [key,value] of Object.entries(patch)){
        const path=key.replace(/\[(\d+)\]/g,'.$1').split('.')
        const field=path.pop()
        path.reduce((row,k)=>row[k],this.data)[field]=value
      }
    }
  }
  await page.openInbox()
  patches.length=calls.length=0
  return {page,calls,patches}
}

test('20 条消息逐条展开收起，仅更新选中行，已读回执只写一次',async t=>{
  const {page,calls,patches}=await setup(t)
  for(let i=1;i<=20;i++){
    await page.visitMessage(visit(i))
    assert.match(page.data.noticeSummary.when,/待复查/)
    await page.visitMessage(visit(i))
  }
  assert.equal(page.data.messages[0].read,true)
  assert.equal(page.data.unreadCount,0)
  assert.equal(calls.filter(c=>c.body).length,1)
  t.diagnostic('setData bytes '+patches.reduce((n,p)=>n+Buffer.byteLength(JSON.stringify(p)),0))
  assert.equal(patches.filter(p=>'messages' in p).length,0)
})

test('连续展开同一摘要仅合并未结束的读取，失败、收起后重试和重新进入均重新鉴权',async t=>{
  const {page,calls}=await setup(t)
  const initial=pending()
  page.respond=()=>initial.promise
  const opens=[]
  for(let i=0;i<10;i++){
    opens.push(page.visitMessage(visit(2)))
    if(i<9)await page.visitMessage(visit(2))
  }
  initial.reject(Error('网络断开'))
  await Promise.all(opens)
  t.diagnostic('summary requests '+calls.length)
  assert.equal(calls.length,1)
  assert.match(page.data.noticeSummary.error,/重试/)
  await page.visitMessage(visit(2))
  page.respond=async()=>order
  await page.visitMessage(visit(2))
  assert.equal(calls.length,2)
  assert.match(page.data.noticeSummary.when,/待复查/)
  await page.visitMessage(visit(2))
  const old=pending()
  page.respond=()=>old.promise
  const late=page.visitMessage(visit(2))
  page.closeInbox()
  page.respond=async path=>path.startsWith('/notices?')?result:order
  await page.openInbox()
  await page.visitMessage(visit(2))
  old.reject(Object.assign(Error('失效'),{statusCode:401}))
  await late
  assert.equal(page.session,'a')
  assert.match(page.data.noticeSummary.when,/待复查/)
  assert.equal(calls.filter(c=>c.path==='/orders/31').length,4)
})

test('全部和未读连续交替仅发两个并发查询，迟到结果不能覆盖最终筛选',async t=>{
  const {page,calls}=await setup(t)
  const unread=pending(),all=pending()
  page.respond=path=>path.includes('unread=true')?unread.promise:all.promise
  const switches=Array.from({length:20},(_,i)=>page.filterInbox(filter(i%2?'all':'unread')))
  page.finishListFade()
  all.resolve(result)
  await switches.at(-1)
  unread.reject(Error('超时'))
  await Promise.all(switches)
  t.diagnostic('filter requests '+calls.length)
  assert.equal(calls.length,2)
  assert.equal(page.data.messages.length,20)
  assert.equal(page.data.messageError,'')
  assert.equal(page.data.unreadOnly,false)
  assert.equal(page.data.fading,false)
})

test('第二页筛选失败保留列表和已读截止时间，查询重试不复用失败结果',async t=>{
  const {page,calls}=await setup(t)
  await page.moreInbox()
  const {messages,messageThrough}=page.data
  page.respond=async()=>{throw Error('超时')}
  const run=async promise=>{page.finishListFade();await promise}
  await run(page.filterInbox(filter('unread')))
  assert.equal(page.data.unreadOnly,false)
  assert.equal(page.data.messages,messages)
  assert.equal(page.data.messagePage,2)
  assert.equal(page.data.messageThrough,messageThrough)
  assert.equal(page.data.messageMore,true)
  page.toggleSearch()
  page.editSearch(event({field:'keyword',value:'楼道'}))
  await run(page.searchInbox(event({})))
  assert.equal(page.data.messageError,'超时')
  assert.equal(page.data.inboxCriteria.keyword,'')
  assert.equal(page.data.searchOpen,true)
  assert.equal(page.data.inboxSearch.keyword,'楼道')
  assert.equal(page.data.messages,messages)
  page.respond=async()=>({...result,items:[],total:0})
  await run(page.searchInbox(event({})))
  assert.equal(page.data.searchActive,true)
  assert.equal(page.data.messages.length,0)
  assert.equal(calls.filter(c=>c.path.includes('keyword=')).length,2)
})

test('未读列表切换展开行移除前一条，已读写入失败保留原行并同号重试',async t=>{
  const {page,calls}=await setup(t)
  const unread=result.items.slice(0,2).map(n=>({...n,read:false}))
  let fail=true
  page.respond=async path=>{
    if(path.startsWith('/notices?'))return {items:unread,unreadCount:2,total:2}
    if(path==='/notices/read'&&fail){fail=false;throw Error('超时')}
    return order
  }
  const load=page.filterInbox(filter('unread'))
  page.finishListFade()
  await load
  await page.visitMessage(visit(1))
  assert.equal(page.data.messages[0].read,false)
  assert.equal(page.data.unreadCount,2)
  await page.visitMessage(visit(1))
  assert.equal(calls[1].body.requestId,calls[2].body.requestId)
  assert.equal(page.data.messages[0].read,true)
  await page.visitMessage(visit(2))
  assert.deepEqual(page.data.messages.map(n=>n.id),['2'])
  assert.equal(page.data.messages[0].read,true)
  assert.equal(page.data.unreadCount,0)
  assert.equal(page.inboxReads,null)
})

test('刷新失败使旧摘要失效，撤权后不保留消息和筛选数据',async t=>{
  const {page}=await setup(t)
  const delayed=pending()
  page.respond=()=>delayed.promise
  const old=page.visitMessage(visit(2))
  page.respond=async()=>{throw Error('超时')}
  await page.refreshInbox()
  delayed.resolve(order)
  await old
  assert.equal(page.data.noticeId,'')
  assert.equal(page.data.noticeSummary,null)
  assert.equal(page.data.messages.length,20)
  page.respond=async()=>{throw Object.assign(Error('权限变化'),{statusCode:403})}
  await page.refreshInbox()
  assert.equal(page.session,null)
  assert.equal(page.inboxReads,null)
  assert.equal(page.data.inboxOpen,false)
  assert.deepEqual(page.data.messages,[])
})

test('历史抽屉校验日期，短拖回弹，长拖放弃修改，关闭后不污染列表',async t=>{
  const {page,calls}=await setup(t)
  page.toggleSearch()
  page.editSearch(event({field:'from',value:'2026-12-29'}))
  page.editSearch(event({field:'to',value:'2026-12-28'}))
  page.searchInbox(event({}))
  assert.match(page.data.messageError,/日期/)
  page.refreshInbox()
  assert.equal(calls.length,0)
  const drag=dy=>{
    page.sheetStart({timeStamp:20,touches:[{clientY:150}]})
    page.sheetMove({touches:[{clientY:150+dy}]})
    page.sheetEnd({timeStamp:400,changedTouches:[{clientY:150+dy}]})
  }
  drag(25)
  assert.equal(page.data.sheetOffset,0)
  assert.equal(page.data.sheetClosing,false)
  drag(120)
  assert.equal(page.data.sheetClosing,true)
  await new Promise(resolve=>setTimeout(resolve,220))
  assert.equal(page.data.searchOpen,false)
  assert.equal(page.data.messageError,'')
  page.toggleSearch()
  assert.equal(page.data.inboxSearch.from,'')
  page.closeSheet()
  page.closeInbox()
  assert.equal(page.sheetTimer,null)
  assert.equal(page.data.sheetClosing,false)
})

test('历史请求失败时不重新打开已关闭的抽屉，原列表和筛选条件不变',async t=>{
  const {page}=await setup(t)
  const request=pending()
  page.respond=()=>request.promise
  const original=page.data.messages
  page.toggleSearch()
  page.editSearch(event({field:'type',value:'task'}))
  const loading=page.searchInbox(event({}))
  page.closeSheet()
  page.finishListFade()
  await new Promise(resolve=>setTimeout(resolve,220))
  request.reject(Error('超时'))
  await loading
  assert.equal(page.data.searchOpen,false)
  assert.equal(page.data.messageError,'超时')
  assert.equal(page.data.messages,original)
  assert.equal(page.data.inboxCriteria.type,'')
})
