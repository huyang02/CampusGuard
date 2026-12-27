const assert=require('node:assert/strict')
const path=require('node:path')

module.exports=async function webContract(){
  const dependency=name=>require(path.join(__dirname,'../.vendor/spec-check/node_modules',name))
  const doc=await dependency('@apidevtools/swagger-parser').validate(path.resolve(__dirname,'../docs/admin-openapi.json'))
  const ajv=new (dependency('ajv'))({strict:false,allErrors:true})
  dependency('ajv-formats')(ajv)
  const covered=new Set()
  return {
    check(route,status,data,method){
      const key=route.split('?')[0].replace(/\/files\/\d+$/,'/files/{fileId}').replace(/\/\d+(?=\/|$)/,'/{id}')
      const op=doc.paths[key]?.[method]
      assert.ok(op?.responses[status],route+' missing in admin OpenAPI')
      if(status===200){
        const content=op.responses[status].content
        if(!content['application/json']){
          assert.ok(content[data.type]&&data.bytes.length>0)
          covered.add(method+' '+key)
          return
        }
        const schema=content['application/json'].schema
        assert.ok(ajv.validate(schema,data),op.operationId+' '+ajv.errorsText())
      }
      covered.add(method+' '+key)
    },
    finish(){
      assert.deepEqual([...covered].sort(),Object.entries(doc.paths).flatMap(([key,ops])=>Object.keys(ops).map(method=>method+' '+key)).sort())
      console.log('PASS admin OpenAPI responses:',covered.size)
    }
  }
}
