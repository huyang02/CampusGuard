<script setup lang="ts">
import {computed,onMounted,onUnmounted,ref,watch} from 'vue'
import {ElButton} from 'element-plus'
import {HttpError} from './api'
import {all,mutation} from './planning'
import {time,priority,type OrderDetail} from './orders'

const props=defineProps<{item:OrderDetail}>()
const emit=defineEmits<{saved:[message:string];close:[];expired:[message:string];reload:[]}>()
const transfer=props.item.status==='assigned'
const label=transfer?'转派':'派单'
const path='/orders/'+props.item.id
const workers=ref<{id:string;name:string}[]>([])
const loading=ref(false),saving=ref(false),preview=ref(false),conflict=ref(false),error=ref('')
const person=ref(''),due=ref(''),level=ref('regular'),reason=ref('')
const worker=computed(()=>workers.value.find(w=>w.id===person.value))
const ctrl=new AbortController(),send=mutation()
const instant=computed(()=>Date.parse(due.value+':00+08:00'))
const validation=ref('')
const preset=ref<number>()
function setDeadline(hours:number){
  preset.value=hours
  // The API interprets datetime-local as Beijing time regardless of the browser's time zone.
  due.value=new Date(Date.now()+(hours+8)*3600000).toISOString().slice(0,16)
}
function validate(){
  if(transfer)return reason.value.trim()?'':'请填写转派原因'
  return Number.isFinite(instant.value)&&instant.value>Date.now()?'':'请选择将来的整改期限'
}
watch([due,reason],()=>{if(validation.value)validation.value=validate()})
function cancel(){
  return !saving.value&&(!(person.value||due.value||reason.value||level.value!=='regular')||confirm('放弃尚未提交的'+label+'信息？'))
}
defineExpose({cancel})
function failed(e:unknown){
  if(ctrl.signal.aborted)return
  if(e instanceof HttpError&&[401,403].includes(e.status)){emit('expired',e.message);return}
  conflict.value=e instanceof HttpError&&[404,409].includes(e.status)
  error.value=e instanceof Error&&e.name==='Error'?e.message:'请求失败，请重试'
}
async function candidates(){
  loading.value=true
  error.value=''
  try{
    const data=await all<{id:string;name:string}>(path+'/workers',ctrl.signal)
    workers.value=data.filter(x=>x.id!==props.item.assigneeId)
  }catch(e){failed(e)}
  finally{loading.value=false}
}
async function submit(){
  if(saving.value||!worker.value||conflict.value)return
  error.value=''
  if(!preview.value){
    validation.value=validate()
    if(validation.value)return
    preview.value=true
    return
  }
  const input={version:props.item.version,assigneeId:person.value,...(transfer?
    {reason:reason.value.trim()}:{priority:level.value,dueAt:new Date(instant.value).toISOString()})}
  saving.value=true
  try{
    await send(path+(transfer?'/transfer':'/assign'),input,ctrl.signal)
    if(!ctrl.signal.aborted)emit('saved',props.item.code+' 已'+(transfer?'转派':'指派')+'给 '+worker.value.name)
  }catch(e){failed(e)}
  finally{saving.value=false}
}
onMounted(candidates)
onUnmounted(()=>ctrl.abort())
</script>

<template>
<form class="order-editor" @submit.prevent="submit">
  <div class="pair">
    <h3>{{preview?'核对'+label:transfer?'更换整改员':'安排整改'}}</h3>
    <ElButton text :disabled="saving" @click="cancel()&&emit('close')">取消</ElButton>
  </div>
  <p v-if="transfer">保留原期限 {{time(item.dueAt!)}} 和{{priority(item)}}优先级</p>
  <p v-if="loading">正在核对点位辖区…</p>
  <template v-else-if="!workers.length">
    <p v-if="!error">该点位暂无{{transfer?'其他':''}}可用整改员</p>
    <ElButton v-if="!conflict" @click="candidates">重新查询</ElButton>
  </template>
  <template v-else-if="preview">
    <strong>{{transfer?item.assigneeName+' → ':''}}{{worker?.name}} · #{{worker?.id}}</strong>
    <p v-if="transfer">转派原因　{{reason}}</p>
    <p v-else>{{level==='priority'?'优先':'常规'}} · 截止 {{time(new Date(instant).toISOString())}}（北京时间）</p>
    <small>确认后将通知{{transfer?'原负责人和新整改员':'整改员'}}</small>
  </template>
  <template v-else>
    <label>整改员
      <select v-model="person" required aria-label="整改员">
        <option value="" disabled>请选择辖区整改员</option>
        <option v-for="w in workers" :key="w.id" :value="w.id">{{w.name}} · #{{w.id}}</option>
      </select>
    </label>
    <label v-if="transfer">转派原因<textarea v-model="reason" rows="2" required maxlength="500" placeholder="请说明交接原因"/></label>
    <div v-else class="deadline">
      <label>期限（北京时间）<input v-model="due" @input="preset=undefined" type="datetime-local" required max="9999-12-31T23:59"/></label>
      <label>优先级<select v-model="level"><option value="regular">常规</option><option value="priority">优先</option></select></label>
    </div>
    <div v-if="!transfer" class="preset-hours" role="group" aria-label="快捷期限">
      <button v-for="hours in [2,24,72]" :key="hours" type="button" :aria-pressed="preset===hours" @click="setDeadline(hours)">{{hours}} 小时后</button>
    </div>
  </template>
  <p v-if="validation||error" role="alert" class="error">{{validation||error}}</p>
  <ElButton v-if="conflict" @click="emit('reload')">重读工单</ElButton>
  <div v-else-if="workers.length" class="commit">
    <ElButton v-if="preview" :disabled="saving" @click="preview=false;error=''">返回修改</ElButton>
    <ElButton type="primary" :loading="saving" native-type="submit">{{preview?'确认':'核对'}}{{label}}</ElButton>
  </div>
</form>
</template>
