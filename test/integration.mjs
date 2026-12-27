import {spawnSync} from 'node:child_process'
const res=spawnSync(process.execPath,['test/native.mjs'],{stdio:'inherit',windowsHide:true,env:{...process.env,FLOW_FIXTURE:'1'}})
if(res.error)throw res.error
process.exitCode=res.status??1
