<script setup lang="ts">
import {onUnmounted,ref,watch} from 'vue'
import {ElButton} from 'element-plus'
import {mutation,problem} from './planning'

const props=defineProps<{id:string;version:number;kind:'plan'|'task'|'resume';ended?:boolean;disabled?:boolean}>()
const emit=defineEmits<{done:[];busy:[v:boolean];expired:[message:string]}>()
const editing=ref(false),reason=ref(''),busy=ref(false),error=ref('')
const life=new AbortController()
const send=mutation()
const pause=props.kind==='plan'
const resume=props.kind==='resume'
const title=resume?'恢复计划':pause?'暂停计划':'取消班次'
const target=resume?'/plans/'+props.id+'/resume':pause?'/plans/'+props.id+'/pause':'/tasks/'+props.id+'/cancel'
function cancel(){
  return !busy.value&&(!editing.value||!reason.value.trim()||confirm('离开将清空已填写的'+title+'原因，继续吗？'))
}
defineExpose({cancel,editing})
function close(){
  if(!cancel())return
  editing.value=false
  reason.value=error.value=''
}
function warnBeforeUnload(event:BeforeUnloadEvent){
  event.preventDefault()
  event.returnValue=true
}
watch(()=>editing.value&&!!reason.value.trim(),(dirty,_,onCleanup)=>{
  if(!dirty)return
  window.addEventListener('beforeunload',warnBeforeUnload)
  onCleanup(()=>window.removeEventListener('beforeunload',warnBeforeUnload))
})
async function submit(){
  if(!reason.value.trim()||busy.value||props.disabled)return
  error.value=''
  busy.value=true
  emit('busy',true)
  try{
    await send(target,
      {version:props.version,reason:reason.value.trim()},life.signal)
    emit('done')
  }catch(e){if(!life.signal.aborted)error.value=problem(e,m=>emit('expired',m))}
  finally{busy.value=false;emit('busy',false)}
}
onUnmounted(()=>life.abort())
</script>
<template>
  <div class="stop-action">
    <ElButton v-if="!editing" :disabled="disabled" @click="editing=true">{{title}}</ElButton>
    <form v-else @submit.prevent="submit">
      <p v-if="resume">{{ended?'计划已过期，恢复后只能手动补发。':'恢复后按计划生成今天及以后的班次，不自动补发往日班次。'}}已取消的班次不会重开。</p>
      <p v-else>{{pause?'暂停后停止自动排班，已有班次继续保留。':'取消后不能重新发布该班次，同一计划的其他日期不受影响。'}}</p>
      <label>{{title}}原因<input v-model="reason" maxlength="500" required :disabled="busy"></label>
      <p v-if="error" role="alert" class="error">{{error}}</p>
      <ElButton :disabled="busy" @click="close">返回</ElButton>
      <ElButton native-type="submit" :type="resume?'primary':'danger'" :loading="busy" :disabled="!reason.trim()||disabled">确认{{title}}</ElButton>
    </form>
  </div>
</template>
