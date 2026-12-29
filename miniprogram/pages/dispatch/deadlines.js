const defaults=[{hours:'2',pinned:true},{hours:'24',pinned:true}]
const editor={presetForm:false,draftHours:'',editingHours:'',presetError:''}
const initial={...editor,presetOpen:false,presets:defaults,presetReady:false}
const key=page=>page.draftOwner+':deadline-presets'
const valid=value=>typeof value==='string'&&/^(?:\d+\.?\d*|\.\d+)$/.test(value)&&
  Number(value)>=1/60&&Number(value)<=999999
function load(page){
  if(!page.draftOwner)return {...initial,presetError:'无法识别账号，请重新登录后设置'}
  try{
    const saved=wx.getStorageSync(key(page))
    const presets=saved==null||saved===''?defaults:saved
    if(!Array.isArray(presets)||!presets.every(p=>valid(p?.hours)&&typeof p.pinned==='boolean'))
      return {...initial,presetError:'快捷时长数据异常，暂时使用默认值'}
    return {...initial,presets,presetReady:true}
  }catch{
    return {...initial,presetError:'未能读取快捷时长，请返回后重试'}
  }
}
function commit(page,presets,patch={}){
  const d=page.data
  if(!d.presetOpen||page.gone||!d.presetReady)return
  if(!page.session)return page.setData({presetError:'登录已失效，请重新登录后设置'})
  try{wx.setStorageSync(key(page),presets)}
  catch{
    page.setData({presetError:'保存失败，请检查本机存储后重试'})
    return
  }
  // Changing shortcuts never silently changes the date already chosen on this order.
  const selected=presets.some(p=>p.pinned&&p.hours===d.quickHours)
  page.setData({presets,quickHours:selected?d.quickHours:'',presetError:'',...patch})
}
const methods={
  openPresets(){
    if(this.data.operation!=='assign'||!this.data.editing||this.data.writing)return
    this.setData({...load(this),presetOpen:true})
  },
  closePresets(){
    this.setData({...editor,presetOpen:false})
  },
  addPreset(){this.setData({...editor,presetForm:true})},
  inputPreset(e){this.setData({draftHours:e.detail.value,presetError:''})},
  editPreset(e){
    const hours=String(e.currentTarget.dataset.hours)
    this.setData({presetForm:true,editingHours:hours,draftHours:hours,presetError:''})
  },
  cancelPreset(){this.setData(editor)},
  savePreset(){
    const {draftHours,editingHours,presets}=this.data
    if(!valid(draftHours))return this.setData({presetError:'请输入有效的小时数，如 1.5'})
    const hours=String(Number(draftHours))
    if(presets.some(p=>p.hours!==editingHours&&p.hours===hours))
      return this.setData({presetError:'该时长已存在'})
    const next=editingHours?presets.map(p=>p.hours===editingHours?{...p,hours}:p):
      [...presets,{hours,pinned:true}]
    commit(this,next,editor)
  },
  pinPreset(e){
    const hours=String(e.currentTarget.dataset.hours)
    commit(this,this.data.presets.map(p=>p.hours===hours?{...p,pinned:!p.pinned}:p))
  },
  deletePreset(e){
    const hours=String(e.currentTarget.dataset.hours)
    const {presets}=this.data
    wx.showModal({title:'删除快捷时长',content:'删除「'+hours+' 小时后」？已选的整改期限将保留。',confirmText:'删除',
      success:result=>{
        if(result.confirm&&this.data.presets===presets)
          commit(this,presets.filter(p=>p.hours!==hours),this.data.editingHours===hours?editor:{})
      },
      fail:()=>{if(!this.gone&&this.data.presetOpen)this.setData({presetError:'无法确认删除，请重试'})}})
  }
}
module.exports={initial,load,methods}
