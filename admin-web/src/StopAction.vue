<script setup lang="ts">
import {onUnmounted,ref} from 'vue'
import {ElButton} from 'element-plus'
import {mutation,problem} from './planning'

const props=defineProps<{id:string;version:number;kind:'plan'|'task';disabled?:boolean}>()
const emit=defineEmits<{done:[];busy:[v:boolean];expired:[message:string]}>()
const editing=ref(false),reason=ref(''),busy=ref(false),error=ref('')
const life=new AbortController()
const send=mutation()
const pause=props.kind==='plan'
const title=pause?'暂停计划':'取消班次'
async function stop(){
  if(!reason.value.trim()||busy.value||props.disabled)return
  error.value=''
  busy.value=true
  emit('busy',true)
  try{
    await send(pause?'/plans/'+props.id+'/pause':'/tasks/'+props.id+'/cancel',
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
    <form v-else @submit.prevent="stop">
      <p>{{pause?'暂停后保留已有班次，当前版本不支持恢复计划。':'取消后不能重新发布该班次，同一计划的其他日期不受影响。'}}</p>
      <label>{{title}}原因<input v-model="reason" maxlength="500" required :disabled="busy"></label>
      <p v-if="error" role="alert" class="error">{{error}}</p>
      <ElButton :disabled="busy" @click="editing=false">返回</ElButton>
      <ElButton native-type="submit" type="danger" :loading="busy" :disabled="!reason.trim()||disabled">确认{{title}}</ElButton>
    </form>
  </div>
</template>
