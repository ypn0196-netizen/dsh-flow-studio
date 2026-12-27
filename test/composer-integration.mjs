import {spawnSync} from 'node:child_process'
const result=spawnSync(process.execPath,['test/native.mjs'],{env:{...process.env,FLOW_FIXTURE:'1',FLOW_COMPOSER:'1'},stdio:'inherit',windowsHide:true})
if(result.error)throw result.error
process.exitCode=result.status??1
