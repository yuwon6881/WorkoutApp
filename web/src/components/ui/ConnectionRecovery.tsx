import {useState} from 'react';
import {RefreshCw, ShieldCheck, WifiOff} from 'lucide-react';
import {Button} from './Button';
import {StartupScreen} from './StartupScreen';
import './CardFeedback.css';

export function ConnectionRecovery({message,onRetry}:{message:string;onRetry:()=>Promise<void>}){
  const [retrying,setRetrying]=useState(false);

  async function retry(){
    if(retrying)return;
    setRetrying(true);
    try{await onRetry();}
    finally{setRetrying(false);}
  }

  return <StartupScreen className="startup-recovery connection-recovery"><div role="status" className="startup-recovery-copy">
    <span className="recovery-error-icon tone-offline" aria-hidden="true"><WifiOff size={24}/></span>
    <p className="eyebrow">Connection</p>
    <h1 id="startup-heading">Connection paused</h1>
    <p>{message||'The service is temporarily unavailable. Please try again shortly.'}</p>
    <div className="recovery-reassurance">
      <ShieldCheck size={16} aria-hidden="true"/>
      <span>Any workout saved on this device stays safe until you reconnect.</span>
    </div>
    </div>
    <div className="recovery-actions">
      <Button variant="primary" className="full-width" disabled={retrying} aria-busy={retrying} onClick={()=>void retry()}>
        <RefreshCw size={16} className={retrying?'spin':undefined} aria-hidden="true"/>
        Try again
      </Button>
    </div>
  </StartupScreen>;
}
