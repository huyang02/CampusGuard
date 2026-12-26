const {site,place}=require('./campus')
const dashboard=require('./dashboard')
const transport=require('./transport')
const names={admin:'区域管理员',inspector:'巡检员',worker:'整改员',student:'师生'}

// Reuse the launch defaults so sign-out clears every live view in one render.
function initialData(){
  return {
    noticeTask:null,noticeSummary:null,noticeId:'',personal:null,avatar:'',initial:'',avatarHint:'',campusName:site.name,campusShort:site.campus,messageThrough:null,studentSession:false,studentForm:false,changingPassword:false,passwordHint:'',mapOpen:false,mapChoices:[],routeMapFailed:false,fixPoint:null,fixHint:'',
    signedOut:false,signingOut:false,logoutHint:'',activeRole:'',roleLabel:'',roleOptions:[],
    workKind:'',workScope:'',workTarget:'',workNested:false,fading:false,messageWriting:false,
    searchActive:false,searchOpen:false,inboxSearch:{},inboxCriteria:{},meter:null,stats:null,inboxOpen:false,liveTab:0,messageBusy:false,messageMore:false,messageError:'',messagePage:0,
    shownUnreadOnly:false,unreadOnly:false,unreadCount:0,messages:[],worker:false,student:false,inspector:false,
    managed:false,dualRole:false,changeForm:null,previewing:'',submitting:false,
    scanning:false,scanError:'',busy:false,liveError:'',invalidPreview:false,liveName:'',
    expanded:null,binding:'',personNo:'',organization:null,organizations:[],tasks:[],detail:null
  }
}

function profileState(me,previousScope,choice){
  const areas=new Map()
  for(const grant of me.grants){
    if(!areas.has(grant.role))areas.set(grant.role,[])
    areas.get(grant.role).push(place(grant.areaName)||(grant.areaId?'区域 '+grant.areaId:''))
  }
  const roleOptions=Array.from(areas,([id,regions])=>({id,name:names[id]||id,regions:regions.filter(Boolean).join('、')}))
  const activeRole=areas.has(choice)?choice:''
  const enabled=id=>areas.has(id)&&(!activeRole||activeRole===id)
  const admin=enabled('admin'),inspector=enabled('inspector')
  return {
    liveName:me.name,initial:Array.from(me.name||'我')[0],unreadCount:me.unreadCount||0,roleOptions,activeRole,
    roleLabel:names[activeRole]||(roleOptions.length===1?roleOptions[0].name:'全部岗位'),
    student:enabled('student'),worker:enabled('worker'),inspector,
    managed:admin&&(!inspector||!!previousScope),dualRole:admin&&inspector,
    binding:admin||inspector?'approved':'noTasks'
  }
}

function clearAccount(page){
  page.seq=(page.seq||0)+1
  page.statsSeq=(page.statsSeq||0)+1
  page.messageSeq=(page.messageSeq||0)+1
  page.finishListFade()
  page.session=page.sessionBase=page.draftOwner=page.application=null
  page.statsReturn=page.liveTaskId=page.pendingScan=page.readAttempt=page.fix=page.fixRequest=null
  page.expiresAt=0
  page.checks={}
  page.attempts={}
}

function avatarFor(owner){
  try{
    const value=wx.getStorageSync?.(owner+':avatar')
    return typeof value==='string'&&/^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/=]+$/.test(value)?value:''
  }catch{return ''}
}

const actions={
  changeAvatar(e){
    const filePath=e.detail?.avatarUrl,owner=this.draftOwner
    if(!filePath||!owner||!this.session)return
    const attempt=this.avatarAttempt=(this.avatarAttempt||0)+1
    const valid=()=>!this.unloaded&&owner===this.draftOwner&&this.session&&this.avatarAttempt===attempt
    const fail=()=>{if(valid())this.setData({avatarHint:'请选用小于 500 KB 的 JPG、PNG 或 WebP 头像'})}
    wx.getFileSystemManager().readFile({filePath,encoding:'base64',fail,success:({data})=>{
      if(!valid())return
      const type=data.startsWith('/9j/')?'jpeg':data.startsWith('iVBOR')?'png':data.startsWith('UklG')?'webp':''
      if(!type||data.length>666666)return fail()
      const avatar='data:image/'+type+';base64,'+data
      try{wx.setStorageSync(owner+':avatar',avatar);this.setData({avatar,avatarHint:''})}
      catch{this.setData({avatarHint:'本机存储不足，头像未更新'})}
    }})
  },
  resetAvatar(){
    this.avatarAttempt=(this.avatarAttempt||0)+1
    try{wx.removeStorageSync(this.draftOwner+':avatar');this.setData({avatar:'',avatarHint:''})}
    catch{this.setData({avatarHint:'未能清除本机头像，请重试'})}
  },
  toggleLogin(){
    if(this.data.busy||this.data.signingOut)return
    this.setData({studentForm:!this.data.studentForm,liveError:''})
  },
  expireStudent(){
    if(this.unloaded||!this.data.studentSession)return
    clearAccount(this)
    this.setData({...initialData(),studentForm:true,signedOut:true,liveError:'学号登录已过期，请重新登录'})
  },
  togglePassword(){
    if(this.data.busy||!this.data.studentSession)return
    this.setData({changingPassword:!this.data.changingPassword,passwordHint:'',liveTab:3})
    wx.pageScrollTo?.({scrollTop:0,duration:0})
  },
  async submitStudent(e){
    const {busy,signingOut,signedOut,studentForm,studentSession,changingPassword}=this.data
    if(busy||signingOut||this.unloaded)return
    const changing=changingPassword&&studentSession
    if(!changing&&(!signedOut||!studentForm))return
    const {personNo,password,currentPassword,newPassword,repeat}=e.detail.value
    const field=changing?'passwordHint':'liveError'
    if(changing){
      if(!currentPassword||!newPassword||newPassword.length<15||repeat!==newPassword)
        return this.setData({passwordHint:repeat!==newPassword?'两次输入的新密码不一致':'请填写当前密码和至少 15 位的新密码'})
    }else if(!/^\d{4,32}$/.test((personNo||'').trim())||!password){
      return this.setData({liveError:'请输入学号和密码'})
    }
    if(!changing&&!transport.markSignedOut())return this.setData({liveError:'无法关闭微信自动登录，请检查设备存储'})
    this.setData({busy:true,[field]:''})
    try{
      const auth=changing?await transport.request('/me/password',this.session,{currentPassword,newPassword}):
        await transport.request('/sessions/student',null,{personNo:personNo.trim(),password})
      if(this.unloaded)return
      clearAccount(this)
      this.session=auth.sessionToken
      this.expiresAt=Date.parse(auth.expiresAt)
      this.sessionBase=transport.base
      this.draftOwner=transport.storageOwner(auth.profile.id)
      const profile=profileState(auth.profile)
      this.setData({...initialData(),...profile,avatar:avatarFor(this.draftOwner),studentSession:true,liveTab:changing?3:0,
        meter:dashboard(profile,auth.profile.overview,[])})
      if(changing)wx.showToast({title:'密码已修改'})
      else if(auth.passwordChangeRecommended)wx.showModal({
        title:'建议修改初始密码',content:'请设置仅自己知道的密码。也可以稍后在「我的」中修改。',
        confirmText:'修改密码',cancelText:'稍后再说',
        success:r=>{if(r.confirm&&!this.unloaded&&this.session===auth.sessionToken)this.togglePassword()}
      })
    }catch(error){
      if(this.unloaded)return
      if(changing&&error.code==='SESSION_REQUIRED')return this.expireStudent()
      this.setData({busy:false,[field]:error.message})
    }
  },
  switchRole(e){
    const role=e.currentTarget.dataset.role
    const {activeRole,roleOptions,busy,liveTab}=this.data
    if(busy||!this.session||liveTab!==3||activeRole===role)return
    if(role!==''&&!roleOptions.some(r=>r.id===role))return
    this.checks={}
    this.attempts={}
    this.pendingScan=null
    this.setData({activeRole:role,meter:null,liveTab:0,binding:'',tasks:[],detail:null,managed:false,expanded:null})
    wx.pageScrollTo({scrollTop:0,duration:0})
    return this.loadLive()
  },
  confirmLogout(){
    if(this.data.busy||this.data.signingOut||this.confirmingLogout)return
    this.confirmingLogout=true
    wx.showModal({
      title:'退出登录？',content:this.data.studentSession?'退出后需重新输入学号和密码。':'退出当前设备，保留校园身份绑定和本人的巡检草稿。',
      confirmText:'退出登录',confirmColor:'#b42318',
      success:result=>{
        this.confirmingLogout=false
        if(result.confirm&&!this.unloaded)return this.logout()
      },
      fail:()=>{this.confirmingLogout=false}
    })
  },
  async logout(){
    if(this.data.busy||this.data.signedOut||this.unloaded)return
    const token=this.session
    const saved=transport.markSignedOut()
    clearAccount(this)
    this.setData({...initialData(),signedOut:true,signingOut:true})
    wx.pageScrollTo?.({scrollTop:0,duration:0})
    const hints=[]
    if(!saved)hints.push('设备存储不可用，重新打开时可能自动登录。')
    try{
      if(token)await transport.request('/sessions/logout',token,{})
    }catch(error){
      if(error.statusCode!==401)hints.push('已退出本机。服务器未确认退出，原会话可能仍有效，最长 1 小时。')
    }
    if(!this.unloaded)this.setData({signingOut:false,logoutHint:hints.join('')})
  },
  signIn(){
    if(!this.data.signedOut||this.data.signingOut||this.data.busy)return
    return this.loadLive(null,true)
  }
}

module.exports={initialData,profileState,actions,avatarFor}
