<script setup lang="ts">
import {ref,onMounted,onUnmounted,defineAsyncComponent} from 'vue'
import { ElButton,ElInput,ElIcon,ElConfigProvider } from 'element-plus'
import 'element-plus/es/components/button/style/css'
import 'element-plus/es/components/input/style/css'
import 'element-plus/es/components/icon/style/css'
import zhCn from 'element-plus/es/locale/lang/zh-cn'
import {CircleCheckFilled, User as Person, Lock, SwitchButton} from '@element-plus/icons-vue'
import {api,HttpError,type User} from './api'
const Standards=defineAsyncComponent(()=>import('./Standards.vue'))
import Catalog from './Catalog.vue'
const People=defineAsyncComponent(()=>import('./People.vue'))
import Plans from './Plans.vue'
import type {Task} from './api'
import Schedule from './Schedule.vue'

const Audit=defineAsyncComponent(()=>import('./Audit.vue'))
const Statistics=defineAsyncComponent(()=>import('./Statistics.vue'))
const Dispatch=defineAsyncComponent(()=>import('./Dispatch.vue'))
const Intake=defineAsyncComponent(()=>import('./Intake.vue'))
const user=ref<User>()
type Section='tasks'|'people'|'catalog'|'standards'|'intake'|'orders'|'statistics'|'audit'
const section=ref<Section>('tasks')
const personnel=ref<InstanceType<typeof People>>()
const dispatch=ref<InstanceType<typeof Dispatch>>()
const intake=ref<InstanceType<typeof Intake>>()
const standards=ref<InstanceType<typeof Standards>>()
const resources=ref<InstanceType<typeof Catalog>>()
function switchSection(next:Section){
  if(personnel.value&&!personnel.value.cancel())return
  if(dispatch.value&&!dispatch.value.cancel())return
  if(intake.value&&!intake.value.cancel())return
  if(standards.value&&!standards.value.cancel())return
  if(resources.value&&!resources.value.cancel())return
  showTasks()
  section.value=next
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
    section.value=rights.includes('campus:task:read')?'tasks':rights.includes('campus:people:read')?'people':
      rights.includes('campus:point:read')?'catalog':rights.includes('campus:standard:read')?'standards':
      rights.includes('campus:report:read')?'intake':rights.includes('campus:order:read')?'orders':rights.includes('campus:statistics:read')?'statistics':'audit'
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
  <header>
    <div class="brand"><ElIcon><CircleCheckFilled/></ElIcon>校安巡检<span>管理端</span></div>
    <div v-if="user" class="account">
      <ElButton v-if="section!=='tasks' && user.permissions.includes('campus:task:read')" text @click="switchSection('tasks')">返回班次</ElButton>
      <ElButton v-if="section!=='people' && user.permissions.includes('campus:people:read')" text @click="switchSection('people')">人员与授权</ElButton>
      <ElButton v-if="section!=='catalog' && user.permissions.includes('campus:point:read')" text @click="switchSection('catalog')">区域与点位</ElButton>
      <ElButton v-if="section!=='standards' && user.permissions.includes('campus:standard:read')" text @click="switchSection('standards')">标准与路线</ElButton>
      <ElButton v-if="section!=='intake' && user.permissions.includes('campus:report:read')" text @click="switchSection('intake')">上报受理</ElButton>
      <ElButton v-if="section!=='orders' && user.permissions.includes('campus:order:read')" text @click="switchSection('orders')">工单管理</ElButton>
      <ElButton v-if="section!=='statistics' && user.permissions.includes('campus:statistics:read')" text @click="switchSection('statistics')">统计概览</ElButton>
      <ElButton v-if="section!=='audit' && user.permissions.includes('campus:audit:read')" text @click="switchSection('audit')">操作记录</ElButton>
      <b>{{user.name}}</b>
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
  <Plans v-else-if="user && planning" :user="user" @view="showTasks" @expired="invalidate"/>
  <Schedule v-else-if="user" :user="user" :target="target" @plans="planning=true" @expired="invalidate"/>
  <main v-else class="login">
    <form class="panel" @submit.prevent="!loading && authenticate(retry?'logout':'login')">
      <div class="caption">CampusGuard</div>
      <h1>管理端登录</h1>
      <p>使用已关联校园身份的后台账号</p>
      <template v-if="!retry">
        <label for="username">后台账号</label>
        <ElInput id="username" v-model="username" :prefix-icon="Person" size="large" autocomplete="username" maxlength="30" required/>
        <label for="password">密码</label>
        <ElInput id="password" v-model="password" :prefix-icon="Lock" size="large" type="password" show-password autocomplete="current-password" required/>
      </template>
      <p v-if="message" class="error" role="alert">{{message}}</p>
      <ElButton type="primary" native-type="submit" size="large" :loading="loading">{{retry?'重试退出':'登录'}}</ElButton>
    </form>
  </main>
</ElConfigProvider>
</template>
