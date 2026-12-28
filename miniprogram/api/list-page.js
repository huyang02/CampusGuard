const {request}=require('./transport')
const {fadeOut}=require('../utils/list-fade')

// WeChat accepts indexed setData paths. Do not send the previous pages again.
function rowPatch(path,rows,items,append,total){
  if(!append)return {[path]:items}
  const ids=new Set(items.map(row=>row.id))
  if(!items.length||rows.length+items.length>total||ids.size!==items.length||rows.some(row=>ids.has(row.id)))
    throw new Error('列表已变化，请下拉刷新后重试')
  const patch={}
  items.forEach((row,i)=>{patch[path+'['+(rows.length+i)+']']=row})
  return patch
}

// Share only an outstanding read of the same view. Refresh and permission checks never reuse a result.
function loadPage(owner,route,{page,selection,reset,decorate,extra}){
  const previous=owner.listRead
  if(previous&&previous.route===route&&previous.seq===owner.seq&&previous.token===owner.session)
    return previous.promise
  const read={route,seq:++owner.seq,token:owner.session}
  owner.listRead=read
  const current=()=>!owner.gone&&owner.seq===read.seq&&owner.session===read.token
  const append=page>1
  async function run(){
    const fade=selection&&fadeOut(owner)
    if(selection)owner.setData({...selection,notice:'',fading:true,loading:true})
    else if(append)owner.setData({loading:true,error:''})
    else owner.setData({...reset,fading:false,filtered:false,opening:false,detail:null,loading:true,error:'',rows:[],page:0,total:0})
    try{
      const result=await request(route,read.token)
      if(fade)await fade
      if(!current())return
      const items=result.items.map(decorate)
      const rows=rowPatch('rows',owner.data.rows,items,append,result.total)
      owner.setData({...rows,...extra,loading:false,fading:false,filtered:!!selection,error:'',page,total:result.total})
    }catch(err){
      if(!current())return
      if(selection)owner.setData({rows:[],page:0,total:0})
      owner.fail(err)
    }finally{
      if(owner.listRead===read)owner.listRead=null
    }
  }
  read.promise=run()
  return read.promise
}
module.exports={rowPatch,loadPage}
