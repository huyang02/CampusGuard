// Disposable integration suite only. No external tunnel or WeChat credentials.
const assert=require('node:assert/strict')
const http=require('node:http')
const {randomUUID}=require('node:crypto')
const gateway=require('./phone-gateway.cjs')
const subscriptions=require('../miniprogram/api/subscriptions')

// A valid, poorly compressible grayscale PNG, without a private camera fixture.
function largePng(){
  const {crc32,deflateSync}=require('node:zlib')
  const {randomBytes}=require('node:crypto')
  const chunk=(type,bytes)=>{
    const out=Buffer.alloc(bytes.length+12)
    out.writeUInt32BE(bytes.length)
    out.write(type,4)
    bytes.copy(out,8)
    out.writeUInt32BE(crc32(out.subarray(4,-4)),out.length-4)
    return out
  }
  const width=1152,height=1024,header=Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height,4)
  header[8]=8
  const rows=randomBytes((width+1)*height)
  for(let y=0;y<height;y++)rows[y*(width+1)]=0
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))])
}

async function loopback(url){
  const origin='https://fixture.run.pinggy-free.link'
  const config={origin,access:randomUUID(),until:Date.now()+120000}
  const api=new URL(url)
  assert.equal(api.hostname,'127.0.0.1')
  const server=gateway(config,Number(api.port))
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve))
  // Model the proxy's incoming headers, while connecting only to the temporary listener.
  async function send(path,token,status=200,body,slow=false){
    const headers={host:new URL(origin).host,'x-forwarded-proto':'https','x-campus-preview':config.access,
      authorization:'Bearer '+token}
    let data
    if(body){
      const response=new Response(body instanceof FormData?body:JSON.stringify(body))
      data=Buffer.from(await response.arrayBuffer())
      headers['content-type']=body instanceof FormData?response.headers.get('content-type'):'application/json'
      headers['content-length']=data.length
    }
    const result=await new Promise((resolve,reject)=>{
      const req=http.request({host:'127.0.0.1',port:server.address().port,path,headers,method:data?'POST':'GET'},
        res=>{
          const chunks=[]
          res.on('data',c=>chunks.push(c))
          res.on('error',reject)
          res.on('end',()=>resolve({status:res.statusCode,type:res.headers['content-type'],bytes:Buffer.concat(chunks)}))
        })
      req.on('error',reject)
      if(!slow)return req.end(data)
      let offset=0
      const timer=setInterval(()=>{
        req.write(data.subarray(offset,offset+8192))
        offset+=8192
        if(offset>=data.length){
          clearInterval(timer)
          req.end()
        }
      },250)
      req.once('close',()=>clearInterval(timer))
    })
    assert.ok([].concat(status).includes(result.status),path.split('/image/')[0]+' via phone gateway: '+result.status)
    return result.type.startsWith('image/')?result.bytes:JSON.parse(result.bytes)
  }
  const request=(route,...args)=>send('/api/v1'+route,...args)
  async function upload(token,slow=false){
    const form=new FormData()
    const png=slow?largePng():Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')
    form.append('file',new Blob([png],{type:'image/png'}),'test.png')
    form.append('requestId',randomUUID())
    const start=Date.now()
    const result=await request('/attachments',token,200,form,slow)
    if(slow){
      const elapsed=Date.now()-start
      assert.ok(elapsed>35000&&elapsed<90000,'slow upload exceeded client budget: '+elapsed)
      assert.deepEqual(await request('/attachments',token,200,form),result)
      console.log('PASS upload:',png.length,'bytes in',elapsed,'ms at 32 KiB/s, retry returned the same file')
    }
    return result.fileId
  }
  return {server,request,upload,send,origin}
}

module.exports=async function joint({url,call,run,inspector,worker,subscribe,sent}){
  const {server,request,upload,send,origin}=await loopback(url)
  const post=(route,data)=>call(route,200,{...data,requestId:randomUUID()})
  try{
    await send('/api/admin/v1/me',worker,404)
    const point=await post('/points',{areaId:'11',name:'联合验收入口',code:'W5-ENTRY'})
    const label=await call('/points/'+point.id+'/label?version='+point.version)
    const day='2034-01-19'
    const draft=await post('/plans',{areaId:'2',ownerId:'1',shiftKey:'W5-ONCE',startLocal:'08:00',endLocal:'09:00',
      schedule:{type:'once',serviceDate:day},points:[{pointId:point.id,templateVersionId:'11',seq:1}]})
    const published=await post('/plans/'+draft.id+'/publish',{version:draft.version,from:day,to:day})
    assert.equal(published.taskIds.length,1)
    const task=published.taskIds[0]
    // Move just this fixture into the active window, independent of the wall clock.
    run('UPDATE ci_task SET start_at=UTC_TIMESTAMP()-INTERVAL 1 HOUR,due_at=UTC_TIMESTAMP()+INTERVAL 1 HOUR WHERE id='+Number(task))
    const stop=(await request('/tasks/'+task,inspector)).points[0]
    assert.equal(stop.pointId,point.id)
    const path='/task-points/'+stop.id
    const checked=await request(path+'/verify',inspector,200,{requestId:randomUUID(),qrContent:label.qrContent,version:stop.version})
    const file=await upload(inspector,process.argv.includes('--slow-upload'))
    const submit={requestId:randomUUID(),version:checked.version,items:[
      {key:'passage',verdict:'abnormal',note:'入口通道堆物',fileIds:[file]},{key:'light',verdict:'normal'}]}
    const receipt=await request(path+'/submit',inspector,200,submit)
    assert.deepEqual(await request(path+'/submit',inspector,200,submit),receipt)
    assert.equal(receipt.remaining,0)
    const order='/orders/'+receipt.reports[0].orderId
    const detail=await call(order)
    assert.equal(detail.status,'unassigned')
    const evidence=await call(order+'/files/'+file)
    await subscribe(request,worker,'assign')
    const assigned=await post(order+'/assign',{assigneeId:'3',priority:'regular',version:detail.version,
      dueAt:new Date(Date.now()+86400000).toISOString()})
    const reminder=await sent(request,worker,'assign','W1',detail.id)
    const opened=[]
    const page={...subscriptions((route,token)=>request(route,token)),data:{},session:worker,
      reminderId:reminder.split('/').at(-1),openInbox(){},openWorkDetail(...args){opened.push(args)}}
    await page.followReminder()
    assert.deepEqual(opened,[['dispatch','mine',detail.id]])
    const mine=await request(order,worker)
    assert.equal(mine.version,assigned.version)
    const photo=new URL((await request('/attachments/'+file,worker)).url)
    assert.equal(photo.origin,origin)
    assert.deepEqual(await send(photo.pathname,worker),evidence.bytes)
    const after=await upload(worker)
    const round=await request(order+'/rounds',worker,200,{requestId:randomUUID(),version:mine.version,
      note:'入口通道已清理',fileIds:[after]})
    // An assignment link is stale after submission. Resolve the current record only via the worker's inbox.
    const denied=await request(reminder,worker,403)
    assert.equal(denied.code,'OUT_OF_SCOPE')
    assert.equal(denied.targetId,undefined)
    const notices=await request('/notices?size=20&page=1',worker)
    const notice=notices.items.find(n=>n.targetType==='order'&&n.targetId===detail.id&&n.scope==='mine')
    assert.ok(notice)
    const latest=await request('/orders/'+notice.targetId,worker)
    assert.equal(latest.status,'review')
    assert.ok(!latest.actions.includes('submit'))
    console.log('PASS W5 stale assignment denied, current worker inbox opens review without resubmission')
    assert.equal((await call(order+'/files/'+after)).type,'image/png')
    const closed=await post('/rounds/'+round.roundId+'/review',{version:round.version,review:{decision:'approve'}})
    assert.equal(closed.status,'closed')
    assert.equal((await request(order,worker)).status,'closed')
    assert.equal((await call('/tasks/'+task)).points[0].status,'inspected')
    console.log('PASS W5 Web label and plan → gateway verification, upload and retry → Web assignment → simulated reminder, mobile repair and Web review')
  } finally {
    server.close()
    server.closeAllConnections()
  }
}
