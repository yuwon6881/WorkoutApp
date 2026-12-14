import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {beforeEach,describe,expect,it,vi} from 'vitest';
import {defaultDevicePreferences} from '../lib/workoutDevicePreferences';
const native=vi.hoisted(()=>({enabled:true,request:vi.fn(),change:undefined as undefined|((wanted:boolean)=>Promise<void>),
  setLogChange:undefined as undefined|((wanted:boolean)=>void)}));
vi.mock('../lib/platform',()=>({hasNativeWorkoutStore:()=>native.enabled,isNative:()=>native.enabled,
  getAlertCapabilities:async()=>null,openNativeSettings:vi.fn(),testNativeAlert:vi.fn()}));
vi.mock('../lib/restTimer',()=>({requestRestAlerts:native.request,testAlarmSound:vi.fn(),warmAlarm:vi.fn()}));
vi.mock('../lib/push/firebaseMessaging',()=>({getWorkoutPushDeviceId:()=> 'device',
  deleteWorkoutPushToken:vi.fn(),registerWorkoutPushDevice:vi.fn()}));
vi.mock('./ui/Switch',()=>({Switch:(props:{label:string;onChange:(wanted:boolean)=>Promise<void>})=>{
  if(props.label==='Rest notifications')native.change=props.onChange;
  if(props.label==='Log set from notification')native.setLogChange=props.onChange;
  return null;
}}));
import {RestAlertSettings} from './RestAlertSettings';

describe('native notification preference',()=>{
  beforeEach(()=>{vi.resetAllMocks();native.enabled=true;native.change=undefined;native.setLogChange=undefined;});
  function render(){
    const save=vi.fn();
    const saveDevice=vi.fn();
    const notify=vi.fn();
    renderToStaticMarkup(createElement(RestAlertSettings,{
      accountId:'account',preferences:{unit:'kg',theme:'dark',restAlerts:false},
      devicePreferences:defaultDevicePreferences,onPreferences:save,onDevicePreferences:saveDevice,notify,
    }));
    return {save,saveDevice,notify};
  }

  it('keeps notifications disabled after Android denies permission',async()=>{
    native.request.mockResolvedValue('denied');
    const {save,notify}=render();
    await native.change!(true);
    expect(save).toHaveBeenCalledWith(expect.objectContaining({restAlerts:false}));
    expect(notify).toHaveBeenCalled();
  });
  it('enables notifications only after permission is granted',async()=>{
    native.request.mockResolvedValue('granted');
    const {save}=render();
    await native.change!(true);
    expect(save).toHaveBeenCalledWith(expect.objectContaining({restAlerts:true}));
  });
  it('turns notifications off without prompting',async()=>{
    const {save}=render();
    await native.change!(false);
    expect(native.request).not.toHaveBeenCalled();
    expect(save).toHaveBeenCalledWith(expect.objectContaining({restAlerts:false}));
  });
  it('toggles notification set logging on the device preferences',()=>{
    const {saveDevice}=render();
    native.setLogChange!(true);
    expect(saveDevice).toHaveBeenCalledWith(expect.objectContaining({notificationSetLogging:true}));
  });
});

describe('web notification preference',()=>{
  beforeEach(()=>{vi.resetAllMocks();native.enabled=false;});

  it('catches and notifies when saving web rest alert preference fails',async()=>{
    native.request.mockResolvedValue('granted');
    const save=vi.fn().mockRejectedValue(new Error('Rest alert preferences were not saved. Retry in Settings.'));
    const notify=vi.fn();
    renderToStaticMarkup(createElement(RestAlertSettings,{
      accountId:'account',preferences:{unit:'kg',theme:'dark',restAlerts:false},
      devicePreferences:defaultDevicePreferences,onPreferences:save,onDevicePreferences:vi.fn(),notify,
    }));
    await expect(native.change!(true)).resolves.toBeUndefined();
    expect(notify).toHaveBeenCalledWith('Rest alert preferences were not saved. Retry in Settings.');
  });
});
