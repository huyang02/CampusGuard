<script setup lang="ts">
import {computed,onUnmounted,ref} from 'vue'
import {ElButton} from 'element-plus'
import type {Area} from './api'
import {mutation,problem} from './planning'

const props=defineProps<{areas:Area[];areaName:(id:string)=>string}>()
const emit=defineEmits<{close:[];created:[id:string];expired:[message:string]}>()
const jobs={student:'师生',inspector:'巡检员',worker:'整改员'}
const choices=computed(()=>props.areas.filter(a=>a.type==='campus'||a.type==='building'))
const name=ref(''),number=ref(''),area=ref(''),reason=ref('')
const roles=ref<(keyof typeof jobs)[]>([])
const checking=ref(false),saving=ref(false),error=ref('')
const life=new AbortController()
const send=mutation()

function canLeave(){
  if(saving.value)return false
  return !(name.value||number.value||area.value||roles.value.length||reason.value)||confirm('放弃未保存的人员档案？')
}
defineExpose({canLeave})

async function submit(){
  if(saving.value)return
  error.value=''
  const personNo=number.value.trim()
  if(!name.value.trim()||!reason.value.trim()){error.value='请填写姓名和建档原因';return}
  if(!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(personNo)){error.value='学号或工号须以字母或数字开头，可包含点、下划线和短横线';return}
  if(!roles.value.length||!area.value){error.value='请选择所属区域和至少一个岗位';return}
  if(!checking.value){checking.value=true;return}
  saving.value=true
  try{
    const result=await send<{id:string}>('/people',{name:name.value.trim(),personNo,areaId:area.value,
      roles:[...roles.value].sort(),reason:reason.value.trim()},life.signal)
    emit('created',result.id)
  }catch(e){if(!life.signal.aborted)error.value=problem(e,m=>emit('expired',m))}
  finally{saving.value=false}
}
onUnmounted(()=>life.abort())
</script>

<template>
<form class="panel roster" @submit.prevent="submit" autocomplete="off">
  <h2>{{checking?'核对人员档案':'新建人员档案'}}</h2>
  <p>建档后由本人微信登录，选择相同区域并填写学号或工号。审核通过后岗位生效，不会自动生成密码。</p>
  <template v-if="checking">
    <dl>
      <dt>姓名</dt><dd>{{name.trim()}}</dd>
      <dt>学号或工号</dt><dd>{{number.trim()}}</dd>
      <dt>所属区域</dt><dd>{{areaName(area)}}</dd>
      <dt>初始岗位</dt><dd>{{roles.map(r=>jobs[r]).join('、')}}</dd>
      <dt>建档原因</dt><dd>{{reason.trim()}}</dd>
    </dl>
    <p>请对照本人证件核对姓名和编号。保存后列表只显示脱敏编号。</p>
  </template>
  <template v-else>
    <div class="identity">
      <label>姓名<input v-model="name" required maxlength="80" placeholder="与校园证件一致"></label>
      <label>学号或工号<input v-model="number" required maxlength="64" placeholder="保留前导零，区分大小写"></label>
    </div>
    <label>所属区域<select v-model="area" required>
      <option disabled value="">选择校区或楼栋</option>
      <option v-for="a in choices" :key="a.id" :value="a.id">{{areaName(a.id)}}</option>
    </select></label>
    <p v-if="!choices.length" class="error">当前辖区没有可用于微信绑定的校区或楼栋。</p>
    <fieldset>
      <legend>初始岗位（可多选）</legend>
      <label v-for="(label,key) in jobs" :key="key"><input type="checkbox" v-model="roles" :value="key"> {{label}}</label>
    </fieldset>
    <label>建档原因<textarea v-model="reason" required maxlength="500" rows="3" placeholder="例如 新学期巡检员入岗"/></label>
  </template>
  <p v-if="error" role="alert" class="error">{{error}}</p>
  <div class="actions">
    <ElButton :disabled="saving" @click="emit('close')">取消</ElButton>
    <ElButton v-if="checking" :disabled="saving" @click="checking=false;error=''">返回修改</ElButton>
    <ElButton type="primary" native-type="submit" :disabled="!choices.length||!roles.length" :loading="saving">
      {{checking?'确认建档':'核对档案'}}
    </ElButton>
  </div>
</form>
</template>

<style scoped>
.roster{max-width:720px;margin:auto;padding:clamp(16px,3vw,30px);overflow-wrap:anywhere}
h2{font-size:20px;margin:0}
p,dt{color:var(--sub);line-height:1.65}
.identity{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:0 16px}
label,legend{display:block;font-weight:600;font-size:14px}
label{margin-top:16px}
input:not([type=checkbox]),select,textarea{display:block;width:100%;margin-top:8px;border:1px solid #ccd0d6;border-radius:10px;color:inherit;background:white;font:inherit;font-weight:400;padding:10px;resize:vertical}
fieldset{border:none;margin:20px 0 0;padding:0;min-width:0}
fieldset label{display:inline-flex;gap:6px;margin:12px 20px 0 0;align-items:center;font-weight:400}
legend{padding:0}
dl{display:grid;grid-template-columns:auto minmax(0,1fr);gap:14px;padding:18px;background:#f5f6f8;border-radius:14px}
dd{margin:0;line-height:1.65}
.actions{display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;margin-top:20px}
.actions .el-button+.el-button{margin-left:0}
</style>
