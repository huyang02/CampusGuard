const { formatTime } = require('../utils/util')
const key = 'campusinspect:demo:v2'
const roles = [
  {id:'inspect', title:'巡检员', name:'林澈', desc:'扫码核验，逐项检查并记录异常'},
  {id:'admin', title:'管理员', name:'周宁', desc:'分派工单，复查整改结果'},
  {id:'repair', title:'整改员', name:'陈航', desc:'处理隐患，提交整改凭证'},
  {id:'student', title:'师生', name:'许然', desc:'随手拍上报，跟踪处理进度'}
]
const points = [
  {id:0,name:'一楼大厅',code:'CI:A:1:LOBBY',items:['出入口通行','消防设施外观']},
  {id:1,name:'三楼走廊',code:'CI:A:3:HALL',items:['走廊照明','护栏完好情况']},
  {id:2,name:'二楼东侧楼梯口',code:'CI:A:2:EAST',items:['疏散通道','应急照明']}
]
const states = ['待派单','待整改','待复查','已关闭']
const stamp = () => formatTime(new Date()).slice(5,16)
const fresh = () => ({role:'', records:{}, drafts:{}, orders:[], notices:[], seq:0})
const read = () => wx.getStorageSync(key) || fresh()
function save(db){
  try { wx.setStorageSync(key,db) }
  catch(e){ throw Error('本地存储空间不足，请更换较小的照片后重试') }
}
function select(id){
  if(!roles.some(r=>r.id===id)) throw Error('请选择演示身份')
  save({...read(),role:id})
}
function visible(order,role){
  return role==='admin'||(role==='repair'&&order.stage>0)||role===order.source
}
function notify(db,order,action){
  const receivers = new Set(['admin',order.source])
  if(order.stage>0) receivers.add('repair')
  receivers.delete(db.role)
  for(const to of receivers){
    db.notices.unshift({id:++db.seq,to,oid:order.id,title:action,place:order.place,time:stamp(),read:false})
  }
}
function addOrder(db,place,title,note,photo){
  const id='A'+(201+db.orders.length)
  const order={id,place,title,note:note.trim(),photo,source:db.role,stage:0,history:[],time:stamp()}
  db.orders.unshift(order)
  notify(db,order,'新上报 · '+title)
  return id
}
function checkEvidence(note,photo){
  if(!note || !note.trim()) throw Error('请填写说明')
  if(!photo) throw Error('请添加现场照片')
}
function draft(id,record){
  const db=read()
  if(db.role!=='inspect'||!points[id]||db.records[id]) throw Error('无法修改该点位')
  db.drafts[id]=record
  save(db)
}
function submit(id,record){
  const db=read()
  if(db.role!=='inspect'||!points[id]) throw Error('当前身份不能提交巡检')
  if(db.records[id]) return
  const {a,b,note,photo,verified}=record
  if(!verified) throw Error('请先核对点位')
  if(![1,2].includes(a)||![1,2].includes(b)) throw Error('请完成两项检查')
  const ids=[]
  if(a===2 || b===2){
    checkEvidence(note,photo)
    ;[a,b].forEach((v,i)=>{
      if(v===2) ids.push(addOrder(db,points[id].name,points[id].items[i],note,photo))
    })
  }
  db.records[id]={a,b,time:stamp(),ids}
  delete db.drafts[id]
  save(db)
}
function report(id,title,note,photo){
  const db=read()
  if(db.role!=='student'||!points[id]||!title) throw Error('请选择上报位置和类型')
  checkEvidence(note,photo)
  const oid=addOrder(db,points[id].name,title,note,photo)
  save(db)
  return oid
}
const transitions={
  assign:{from:0,to:1,role:'admin',title:'已指派给陈航'},
  repair:{from:1,to:2,role:'repair',title:'已提交整改'},
  reject:{from:2,to:1,role:'admin',title:'退回整改'},
  close:{from:2,to:3,role:'admin',title:'复查通过'}
}
function advance(id,action,note='',photo=''){
  const db=read(), order=db.orders.find(o=>o.id===id), rule=transitions[action]
  if(!order||!rule||db.role!==rule.role||order.stage!==rule.from) throw Error('当前身份或工单状态不允许此操作')
  if(action==='repair') checkEvidence(note,photo)
  if(action==='reject'&&!note.trim()) throw Error('请写明退回原因')
  order.stage=rule.to
  const event={action,title:rule.title,note:note.trim(),photo:action==='repair'?photo:'',time:stamp(),actor:roles.find(r=>r.id===db.role).name}
  order.history.unshift(event)
  notify(db,order,rule.title+' · '+order.title)
  save(db)
}
function markRead(id){
  const db=read()
  db.notices.forEach(n=>{if(n.to===db.role&&(!id||n.oid===id)) n.read=true})
  save(db)
}
function dashboard(){
  const db=read(), role=db.role
  const person=roles.find(r=>r.id===role)
  const orders=db.orders.filter(o=>visible(o,role)).map(o=>({...o,status:states[o.stage]}))
  const notices=db.notices.filter(n=>n.to===role)
  const route=points.map(p=>{
    const record=db.records[p.id]
    return {...p,done:!!record,status:record?'已完成':db.drafts[p.id]?'检查中':'待检查'}
  })
  const count=Object.keys(db.records).length
  const closed=orders.filter(o=>o.stage===3).length
  const pending=orders.filter(o=>role==='admin'?o.stage===0||o.stage===2:role==='repair'?o.stage===1:o.stage!==3)
  return {person,role,orders,route,count,closed,pending,notices,
    totals:states.map((label,stage)=>({label,count:orders.filter(o=>o.stage===stage).length})),
    unread:notices.filter(n=>!n.read).length, issues:db.orders.filter(o=>o.source==='inspect').length,
    next:route.find(p=>!p.done),complete:count===points.length}
}
function sample(){
  const db=read()
  if(db.orders.length||Object.keys(db.records).length||Object.keys(db.drafts).length) throw Error('已有数据，请先重置演示')
  db.role='inspect'
  for(const id of [0,1]) db.records[id]={a:1,b:1,time:stamp(),ids:[]}
  const oid=addOrder(db,points[2].name,'疏散通道','二楼东侧楼梯口堆有纸箱，影响通行。','/assets/before.svg')
  db.records[2]={a:2,b:1,time:stamp(),ids:[oid]}
  db.role='admin'
  save(db)
}
module.exports={roles,points,states,select,read,draft,submit,report,advance,markRead,dashboard,sample,reset:()=>wx.removeStorageSync(key)}
