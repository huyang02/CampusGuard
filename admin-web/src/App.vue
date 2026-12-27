<script setup lang="ts">
import {ref,onMounted,onUnmounted} from 'vue'
import { ElButton,ElInput,ElIcon,ElConfigProvider } from 'element-plus'
import 'element-plus/es/components/button/style/css'
import 'element-plus/es/components/input/style/css'
import 'element-plus/es/components/icon/style/css'
import zhCn from 'element-plus/es/locale/lang/zh-cn'
import {CircleCheckFilled, User as Person, Lock, SwitchButton} from '@element-plus/icons-vue'
import {api,HttpError,type User} from './api'
import Catalog from './Catalog.vue'
import People from './People.vue'
import Plans from './Plans.vue'
import type {Task} from './api'
import Schedule from './Schedule.vue'

const user=ref<User>()
type Section='tasks'|'people'|'catalog'
const section=ref<Section>('tasks')
const personnel=ref<InstanceType<typeof People>>()
const resources=ref<InstanceType<typeof Catalog>>()
function switchSection(next:Section){
  if(personnel.value&&!personnel.value.cancel())return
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

function invalidate(msg:string){
  user.value=undefined
  showTasks()
  password.value=''
  message.value=msg
}

async function authenticate(action:'resume'|'login'|'logout'){
  loading.value=true
  message.value=''
  retry.value=false
  try {
    if(action==='logout'){
      invalidate('')
      username.value=''
      await api.logout()
      channel.postMessage('logout')
      return
    }
    if(action==='login'){
      await api.login(username.value.trim(),password.value)
      channel.postMessage('login')
    }
    user.value=await api.me()
    const rights=user.value.permissions
    section.value=rights.includes('campus:task:read')?'tasks':rights.includes('campus:people:read')?'people':'catalog'
  } catch(e){
    if(action==='logout'){
      message.value='退出尚未确认，请重试退出'
      retry.value=true
    }else if(e instanceof HttpError && e.status===401){
      message.value=action==='login'?'账号、密码或管理权限无效':''
    }else message.value=e instanceof HttpError?e.message:'无法连接管理服务，请稍后重试'
  } finally {
    loading.value=false
    password.value=''
  }
}
const channel=new BroadcastChannel('campus-admin-session')
channel.onmessage=()=>{ if(user.value) invalidate('管理端登录已在其他标签页变化，请刷新') }
onUnmounted(()=>channel.close())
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
      <b>{{user.name}}</b>
      <ElButton :icon="SwitchButton" text @click="authenticate('logout')">退出登录</ElButton>
    </div>
  </header>
  <Catalog ref="resources" v-if="user && section==='catalog'" :user="user" @expired="invalidate"/>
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
