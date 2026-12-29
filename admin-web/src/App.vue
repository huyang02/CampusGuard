<script setup lang="ts">
import {ref,onMounted,onUnmounted,defineAsyncComponent,h,type Component} from 'vue'
import { ElButton,ElInput,ElIcon,ElConfigProvider } from 'element-plus'
import 'element-plus/es/components/button/style/css'
import 'element-plus/es/components/input/style/css'
import 'element-plus/es/components/icon/style/css'
import zhCn from 'element-plus/es/locale/lang/zh-cn'
import {User as Person, Lock, SwitchButton, Right, Calendar, MapLocation, Collection, MessageBox, Tickets, DataAnalysis, Clock} from '@element-plus/icons-vue'
import {api,HttpError,type User,type Task} from './api'
import People from './People.vue'
import Schedule from './Schedule.vue'
import CampusScene from './CampusScene.vue'
import shield from '../../miniprogram/assets/campus-guard-black.svg?inline'
import './access.css'

// An open tab may still refer to a page chunk from the previous deployment.
function sectionView<T extends Component>(loader:()=>Promise<{default:T}>){
  return defineAsyncComponent<T>({
    loader,delay:160,timeout:15000,
    loadingComponent:()=>h('main',{class:'shell section-state',role:'status'},'正在打开页面…'),
    errorComponent:()=>h('main',{class:'shell panel section-state',role:'alert'},[
      h('h2','页面加载失败'),
      h('p','请检查网络，或刷新以加载最新版本。'),
      h('button',{onClick:()=>window.location.reload()},'刷新页面')
    ])
  })
}
const Catalog=sectionView(()=>import('./Catalog.vue'))
const Standards=sectionView(()=>import('./Standards.vue'))
const Plans=sectionView(()=>import('./Plans.vue'))
const Audit=sectionView(()=>import('./Audit.vue'))
const Statistics=sectionView(()=>import('./Statistics.vue'))
const Dispatch=sectionView(()=>import('./Dispatch.vue'))
const Intake=sectionView(()=>import('./Intake.vue'))
const user=ref<User>()
type Section='tasks'|'people'|'catalog'|'standards'|'intake'|'orders'|'statistics'|'audit'
const sectionIcons:Record<Section,Component>={tasks:Calendar,people:Person,catalog:MapLocation,standards:Collection,intake:MessageBox,orders:Tickets,statistics:DataAnalysis,audit:Clock}
const sections:{key:Section;right:string;label:string}[]=[
  {key:'tasks',right:'task',label:'巡检班次'},
  {key:'people',right:'people',label:'人员与授权'},
  {key:'catalog',right:'point',label:'区域与点位'},
  {key:'standards',right:'standard',label:'标准与路线'},
  {key:'intake',right:'report',label:'上报受理'},
  {key:'orders',right:'order',label:'工单管理'},
  {key:'statistics',right:'statistics',label:'统计概览'},
  {key:'audit',right:'audit',label:'操作记录'}
]
const section=ref<Section>('tasks')
const planPage=ref<InstanceType<typeof Plans>>()
const schedule=ref<InstanceType<typeof Schedule>>()
const personnel=ref<InstanceType<typeof People>>()
const dispatch=ref<InstanceType<typeof Dispatch>>()
const intake=ref<InstanceType<typeof Intake>>()
const standards=ref<InstanceType<typeof Standards>>()
const resources=ref<InstanceType<typeof Catalog>>()
function canLeave(){
  return [schedule,planPage,personnel,dispatch,intake,standards,resources].every(page=>!page.value||page.value.cancel())
}
function switchSection(next:Section){
  if(next===section.value&&!planning.value)return
  if(!canLeave())return
  showTasks()
  section.value=next
  window.scrollTo(0,0)
}
const planning=ref(false)
const target=ref<Task>()
function showTasks(task?:Task){
  target.value=task
  planning.value=false
  section.value='tasks'
}
const username=ref('')
const password=ref('')
const loading=ref(true)
const message=ref('')
const retry=ref(false)
let authentication:AbortController|undefined

function invalidate(msg:string){
  user.value=undefined
  showTasks()
  password.value=''
  message.value=msg
}

async function authenticate(action:'resume'|'login'|'logout'){
  if(authentication)return
  if(action==='logout'&&!canLeave())return
  authentication=new AbortController()
  const {signal}=authentication
  loading.value=true
  message.value=''
  retry.value=false
  try {
    if(action==='logout'){
      invalidate('')
      username.value=''
      await api.logout(signal)
      if(signal.aborted)return
      channel.postMessage('logout')
      return
    }
    if(action==='login'){
      await api.login(username.value.trim(),password.value,signal)
      if(signal.aborted)return
      channel.postMessage('login')
    }
    const current=await api.me(signal)
    if(signal.aborted)return
    const rights=current.permissions
    user.value=current
    section.value=sections.find(item=>rights.includes('campus:'+item.right+':read'))?.key??'tasks'
  } catch(e){
    if(signal.aborted)return
    if(action==='logout'){
      message.value='退出尚未确认，请重试退出'
      retry.value=true
    }else if(e instanceof HttpError && e.status===401){
      message.value=action==='login'?'账号、密码或管理权限无效':''
    }else message.value=e instanceof HttpError?e.message:'无法连接管理服务，请稍后重试'
  } finally {
    if(authentication?.signal===signal){
      authentication=undefined
      loading.value=false
      password.value=''
    }
  }
}
const channel=new BroadcastChannel('campus-admin-session')
channel.onmessage=()=>{
  if(!user.value&&!authentication&&!retry.value)return
  authentication?.abort()
  authentication=undefined
  loading.value=retry.value=false
  invalidate('管理端登录已在其他标签页变化，请刷新')
}
onUnmounted(()=>{authentication?.abort();channel.close()})
onMounted(()=>authenticate('resume'))
</script>

<template>
<ElConfigProvider :locale="zhCn">
  <header v-if="user" class="workspace-header">
    <div class="brand"><img :src="shield" alt="">校安巡检</div>
    <nav aria-label="管理模块">
      <template v-for="item in sections" :key="item.key">
        <button v-if="user.permissions.includes('campus:'+item.right+':read')"
          :aria-current="item.key===section?'page':undefined"
          :aria-label="item.key==='tasks'&&section!=='tasks'?'返回班次':undefined"
          @click="switchSection(item.key)">
          <ElIcon aria-hidden="true"><component :is="sectionIcons[item.key]"/></ElIcon>{{item.label}}
        </button>
      </template>
    </nav>
    <div class="account">
      <b :title="user.name">{{user.name}}</b>
      <ElButton :icon="SwitchButton" text @click="authenticate('logout')">退出登录</ElButton>
    </div>
  </header>
  <Audit v-if="user && section==='audit'" @expired="invalidate"/>
  <Statistics v-else-if="user && section==='statistics'" :user="user" @expired="invalidate"/>
  <Dispatch ref="dispatch" v-else-if="user && section==='orders'" :user="user" @expired="invalidate"/>
  <Intake ref="intake" v-else-if="user && section==='intake'" :user="user" @expired="invalidate"/>
  <Standards ref="standards" v-else-if="user && section==='standards'" :user="user" @expired="invalidate"/>
  <Catalog ref="resources" v-else-if="user && section==='catalog'" :user="user" @expired="invalidate"/>
  <People ref="personnel" v-else-if="user && section==='people'" :user="user" @expired="invalidate"/>
  <Plans ref="planPage" v-else-if="user && planning" :user="user" @view="showTasks" @expired="invalidate"/>
  <Schedule ref="schedule" v-else-if="user" :user="user" :target="target" @plans="planning=true" @expired="invalidate"/>
  <main v-else class="login">
    <div class="login-frame">
      <div class="login-art">
        <div class="login-wordmark"><img :src="shield" alt="">校安巡检<span lang="en">CampusGuard</span></div>
        <CampusScene/>
      </div>
      <form :aria-busy="loading" @submit.prevent="!loading && authenticate(retry?'logout':'login')">
        <h1>管理端登录</h1>
        <p class="login-sub">使用已关联校园身份的后台账号</p>
        <template v-if="!retry">
          <label for="username">后台账号</label>
          <ElInput id="username" v-model="username" :prefix-icon="Person" size="large" autocomplete="username" placeholder="请输入账号" maxlength="30" required/>
          <label for="password">密码</label>
          <ElInput id="password" v-model="password" :prefix-icon="Lock" size="large" type="password" show-password autocomplete="current-password" placeholder="请输入密码" required/>
        </template>
        <div class="login-message" aria-live="polite"><p v-if="message" role="alert">{{message}}</p></div>
        <ElButton type="primary" native-type="submit" size="large" :loading="loading">
          {{retry?'重试退出':loading?'正在验证…':'登录'}}<ElIcon v-if="!loading" aria-hidden="true"><Right/></ElIcon>
        </ElButton>
      </form>
    </div>
  </main>
</ElConfigProvider>
</template>
