import subprocess as sp,os,time,tempfile,uuid,xml.etree.ElementTree as ET,re
adb=os.path.expanduser('~/Library/Android/sdk/platform-tools/adb')
if 'CentraQA' not in sp.check_output([adb,'-s','emulator-5554','emu','avd','name']).decode().splitlines():raise RuntimeError("Requires isolated CentraQA emulator")
def shell(*args):return sp.check_output([adb,'-s','emulator-5554','shell',*args]).decode()
def tree():
 time.sleep(.55)
 for attempt in range(3):
  try:
   shell('uiautomator','dump','/sdcard/centra-qa.xml')
   break
  except sp.CalledProcessError:
   if attempt==2:raise
   time.sleep(1)
 return list(ET.fromstring(shell('cat','/sdcard/centra-qa.xml')).iter('node'))
def tap(row):
 x,y,X,Y=map(int,re.findall(r'\d+',row.get('bounds')))
 shell('input','tap',str((x+X)//2),str((y+Y)//2))
def find(label):
 for attempt in range(4):
  for r in tree():
   if label in r.get('text',''):return r
  time.sleep(.8)
 raise Exception(label+' not shown')
def start():
 shell('am','start','-W','-n','cv.centraa.app.qa/cv.centraa.app.Centra')
def server():
 return sp.Popen(['node','api/server.mjs'],env=env)
with tempfile.TemporaryDirectory() as folder:
 password=uuid.uuid4().hex
 env=dict(os.environ,BOOTSTRAP_EMAIL='qa@example.invalid',BOOTSTRAP_PASSWORD=password,TURSO_DATABASE_URL='file:'+folder+'/qa.db',PORT='43901')
 proc=server()
 try:
  sp.check_call([adb,'-s','emulator-5554','install','-r','native/android/build/outputs/apk/debug/Centra-debug.apk'])
  shell('pm','clear','cv.centraa.app.qa')
  shell('pm','grant','cv.centraa.app.qa','android.permission.POST_NOTIFICATIONS')
  start()
  tap(find('Email'));shell('input','text','qa@example.invalid');shell('input','keyevent','KEYCODE_TAB');shell('input','text',password);shell('input','keyevent','KEYCODE_BACK')
  tap(find('Sign in'));time.sleep(1)
  tap(find('Open full workspace'));time.sleep(2)
  find('Open tasks');print('bundled dashboard passed',flush=True)
  shell('input','keyevent','KEYCODE_BACK');time.sleep(1)
  tap(find('New Tasks'));print('login passed',flush=True)
  proc.terminate();proc.wait()
  tap(find('title'));shell('input','text','OfflineExample');shell('input','keyevent','KEYCODE_BACK')
  tap(find('SAVE'));time.sleep(2)
  shell('am','force-stop','cv.centraa.app.qa');start()
  find('OfflineExample');print('encrypted offline relaunch passed',flush=True)
  tap(find("Open full workspace"));time.sleep(2)
  find("Offline ·");find("Open tasks")
  print("Android offline workspace passed",flush=True)
  shell('input','keyevent','KEYCODE_BACK');time.sleep(2)
  proc=server();time.sleep(1);tap(find('Sync'));time.sleep(1)
  find('0 pending');find('OfflineExample');print('queue sync passed')
  shell("am","start","-W","-a","android.intent.action.VIEW","-d","centra://notifications","-n","cv.centraa.app.qa/cv.centraa.app.Centra")
  find("Refresh Notifications")
  print("Android notification link passed")
 finally:
  proc.terminate();proc.wait()
