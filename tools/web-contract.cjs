const assert=require('node:assert/strict')
const path=require('node:path')

module.exports=async function webContract(){
  const dependency=name=>require(path.join(__dirname,'../.vendor/spec-check/node_modules',name))
  const doc=await dependency('@apidevtools/swagger-parser').validate(path.resolve(__dirname,'../docs/admin-openapi.json'))
  const ajv=new (dependency('ajv'))({strict:false,allErrors:true})
  dependency('ajv-formats')(ajv)
  const covered=new Set()
  return {
    check(route,status,data){
      const key=route.split('?')[0].replace(/^\/tasks\/\d+$/,'/tasks/{id}')
      const op=doc.paths[key]?.[status===204?'post':'get']
      assert.ok(op?.responses[status],route+' missing in admin OpenAPI')
      if(status===200){
        const schema=op.responses[status].content['application/json'].schema
        assert.ok(ajv.validate(schema,data),op.operationId+' '+ajv.errorsText())
      }
      covered.add(key)
    },
    finish(){
      assert.deepEqual([...covered].sort(),Object.keys(doc.paths).sort())
      console.log('PASS admin OpenAPI responses:',covered.size)
    }
  }
}
