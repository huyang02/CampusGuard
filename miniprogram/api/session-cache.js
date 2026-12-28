// The synchronous marker never contains a credential. Older clients stored a WeChat opt-in boolean.
const warn=require('./diagnostics')
const key='campus:wechat:remembered'
const slotPrefix='campus:resume:v1:'
let generation=0
function marker(){
  try{return wx.getStorageSync?.(key)}catch(e){warn('session.marker.read',e);return false}
}
function remove(slot){
  if(typeof slot!=='string'||!slot.startsWith(slotPrefix))return
  try{wx.removeStorageSync(slot)}catch(e){warn('session.ticket.remove',e)}
}
function reset(wechat=false){
  generation++
  const old=marker()
  let saved=false
  try{wx.setStorageSync(key,wechat);saved=true}catch(e){warn('session.marker.save',e)}
  remove(old?.slot)
  return saved
}
function supported(){
  try{return wx.canIUse?.('setStorage.object.encrypt')&&wx.canIUse('getStorage.object.encrypt')}
  catch(e){warn('session.encryption.check',e);return false}
}
function selected(base){
  const value=marker()
  return value?.base===base&&value.slot?.startsWith?.(slotPrefix)?value:null
}
function wechatEnabled(base){
  return marker()===true||selected(base)?.student===false
}
async function save(base,auth){
  if(!auth.resumeTicket)return
  const student=typeof auth.passwordChangeRecommended==='boolean'
  const secure=base.startsWith('https://')||base==='http://127.0.0.1:8080/api/v1'
  if(!secure||!supported())return
  reset()
  const id=generation
  const slot=slotPrefix+Date.now()+'-'+id
  try{
    // Never save a password, business token, confirmation challenge or profile.
    await new Promise((resolve,reject)=>wx.setStorage({
      key:slot,encrypt:true,data:{base,ticket:auth.resumeTicket,expiresAt:auth.expiresAt},
      success:resolve,fail:reject
    }))
    if(id!==generation)return remove(slot)
    wx.setStorageSync(key,{slot,base,student})
  }catch(e){warn('session.ticket.save',e);remove(slot)}
}
async function read(selection,base){
  if(!supported()||selection.base!==base)return null
  try{
    const data=await new Promise((resolve,reject)=>wx.getStorage({
      key:selection.slot,encrypt:true,success:r=>resolve(r.data),fail:reject
    }))
    if(data?.base===base&&selected(base)?.slot===selection.slot&&Date.parse(data.expiresAt)>Date.now())
      return data.ticket
  }catch(e){warn('session.ticket.read',e)}
  return null
}
module.exports={selected,wechatEnabled,reset,save,read}
