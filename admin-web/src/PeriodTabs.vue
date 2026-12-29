<script setup lang="ts">
import {computed} from 'vue'

const props=defineProps<{from:string;to:string}>()
defineEmits<{choose:[start:string,end:string]}>()
const choices=[1,7,30]
const day=(n:number)=>new Date(Date.now()+28800000-(n-1)*86400000).toISOString().slice(0,10)
const active=computed(()=>props.to===day(1)?choices.findIndex(n=>props.from===day(n)):-1)
</script>

<template>
<div class="periods" role="group" aria-label="快捷日期" :style="{'--slot':Math.max(0,active)}" :class="{custom:active<0}">
  <button v-for="(n,i) in choices" :key="n" type="button" :aria-pressed="active===i" @click="$emit('choose',day(n),day(1))">
    {{n===1?'今日':'近 '+n+' 天'}}
  </button>
</div>
</template>

<style scoped>
.periods{display:grid;grid-template-columns:repeat(3,1fr);padding:4px;border-radius:13px;position:relative;background:#e6e9ee;isolation:isolate}
.periods::before{content:"";position:absolute;z-index:-1;inset:4px auto 4px 4px;width:calc((100% - 8px)/3);background:#fff;border-radius:10px;box-shadow:0 1px 4px #273a4a1a;transform:translateX(calc(var(--slot)*100%));transition:transform .26s cubic-bezier(.2,.85,.27,1.08),opacity .14s}
.periods.custom::before{opacity:0}
.periods button{font:inherit;font-size:13px;font-weight:500;white-space:nowrap;border:0;background:transparent;color:#586271;padding:0 12px;height:31px;border-radius:10px;cursor:pointer;transition:color .18s,transform .18s}
.periods button:hover,.periods button[aria-pressed=true]{color:#151c22;font-weight:650}
.periods button:active{transform:scale(.96)}
</style>
