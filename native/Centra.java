package cv.centraa.app;
import android.app.Activity;
import android.os.Bundle;
import android.widget.*;
import android.view.*;
import org.json.*;
import java.net.*;
import java.io.*;
import java.nio.charset.StandardCharsets;

public class Centra extends Activity {
    LinearLayout column;
    String token="";
    boolean busy;
    JSONArray items=new JSONArray();
    javax.crypto.SecretKey deviceKey() throws Exception {
        java.security.KeyStore store=java.security.KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if(!store.containsAlias("centra")){
            javax.crypto.KeyGenerator gen=javax.crypto.KeyGenerator.getInstance("AES","AndroidKeyStore");
            gen.init(new android.security.keystore.KeyGenParameterSpec.Builder("centra",3)
                .setBlockModes("GCM").setEncryptionPaddings("NoPadding").build());
            gen.generateKey();
        }
        return (javax.crypto.SecretKey)store.getKey("centra",null);
    }
    void persist() throws Exception{
        javax.crypto.Cipher c=javax.crypto.Cipher.getInstance("AES/GCM/NoPadding");
        c.init(javax.crypto.Cipher.ENCRYPT_MODE,deviceKey());
        JSONObject state=new JSONObject().put("token",token).put("items",items).put("api",Config.API);
        byte[] bytes=c.doFinal(state.toString().getBytes(StandardCharsets.UTF_8));
        ByteArrayOutputStream out=new ByteArrayOutputStream();
        out.write(c.getIV());out.write(bytes);
        try(FileOutputStream file=openFileOutput("cache.new",MODE_PRIVATE)){file.write(out.toByteArray());}
        if(!getFileStreamPath("cache.new").renameTo(getFileStreamPath("cache")))throw new IOException();
    }
    void restore(){
        try(FileInputStream in=openFileInput("cache")){
            byte[] data=new byte[(int)in.getChannel().size()];
            new DataInputStream(in).readFully(data);
            javax.crypto.Cipher c=javax.crypto.Cipher.getInstance("AES/GCM/NoPadding");
            c.init(javax.crypto.Cipher.DECRYPT_MODE,deviceKey(),new javax.crypto.spec.GCMParameterSpec(128,data,0,12));
            JSONObject state=new JSONObject(new String(c.doFinal(data,12,data.length-12),StandardCharsets.UTF_8));
            if(Config.API.equals(state.getString("api"))){
                items=state.getJSONArray("items");token=state.getString("token");
            }
        }catch(Exception ignored){deleteFile("cache");}
    }
    void notifyDue(){
        if(android.os.Build.VERSION.SDK_INT>=33 && checkSelfPermission("android.permission.POST_NOTIFICATIONS")!=0){
            requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"},1);return;
        }
        android.app.NotificationManager manager=getSystemService(android.app.NotificationManager.class);
        manager.createNotificationChannel(new android.app.NotificationChannel("due","Due today",3));
        int due=0;
        for(int i=0;i<items.length();i++){
            JSONObject row=items.optJSONObject(i);
            if(row.optInt("done")==0 && java.time.LocalDate.now().toString().equals(row.optString("due")))due++;
        }
        if(due>0)manager.notify(1,new android.app.Notification.Builder(this,"due").setContentTitle("Centra").setContentText(due+" due today").setSmallIcon(android.R.drawable.ic_dialog_info).setOnlyAlertOnce(true).build());
        else manager.cancel(1);
    }
    EditText email,password,title;
    public void onCreate(Bundle state){
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        ScrollView view=new ScrollView(this);
        column=new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setPadding(48,96,48,48);
        view.addView(column);
        setContentView(view);
        restore();
        render();
    }
    EditText field(String name){
        EditText e=new EditText(this);
        e.setHint(name);
        e.setSingleLine();
        column.addView(e);
        return e;
    }
    void button(String name,View.OnClickListener action){
        Button b=new Button(this);
        b.setText(name);
        b.setAllCaps(false);
        b.setOnClickListener(action);
        column.addView(b);
    }
    void render(){
        column.removeAllViews();
        TextView heading=new TextView(this);
        heading.setText("Centra");
        heading.setTextSize(34);
        column.addView(heading);
        if(token.isEmpty()){
            email=field("Email");
            password=field("Password");
            password.setInputType(129);
            button("Sign in",v->sync("login",email.getText().toString(),password.getText().toString()));
            return;
        }
        title=field("New task");
        button("Add task",v->sync("add",title.getText().toString(),""));
        button("Refresh",v->sync("","",""));
        button("Sign out",v->sync("logout","",""));
        for(int i=0;i<items.length();i++){
            JSONObject row=items.optJSONObject(i);
            button((row.optInt("done")==1?"✓ ":"○ ")+row.optString("title")+"\n"+row.optString("kind")+" "+row.optString("due")+"\n"+row.optString("detail"),v->sync("toggle",row.toString(),""));
        }
    }
    String request(String path,JSONObject data)throws Exception{
        HttpURLConnection c=(HttpURLConnection)new URL(Config.API+path).openConnection();
        c.setInstanceFollowRedirects(false);
        c.setConnectTimeout(10000);
        c.setReadTimeout(15000);
        c.setRequestProperty("Authorization","Bearer "+token);
        try{
            if(data!=null){
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type","application/json");
                try(OutputStream out=c.getOutputStream()){out.write(data.toString().getBytes(StandardCharsets.UTF_8));}
            }
            try(InputStream in=c.getInputStream();ByteArrayOutputStream out=new ByteArrayOutputStream()){
                byte[] buf=new byte[4096];
                int n;
                while((n=in.read(buf))!=-1)out.write(buf,0,n);
                return out.toString("UTF-8");
            }
        }finally{c.disconnect();}
    }
    void sync(String action,String a,String b){
        if(busy)return;
        busy=true;
        new Thread(()->{
            try{
                if(action.equals("login"))token=new JSONObject(request("/login",new JSONObject().put("email",a).put("password",b))).getString("token");
                if(action.equals("add"))request("/items",new JSONObject().put("kind","Tasks").put("title",a));
                if(action.equals("toggle")){
                    JSONObject row=new JSONObject(a);
                    request("/items",row.put("done",1-row.getInt("done")));
                }
                if(action.equals("logout")){
                    try{request("/logout",new JSONObject());}catch(Exception ignored){}
                    deleteFile("cache");deleteFile("cache.new");
                    token="";
                    items=new JSONArray();
                }else {items=new JSONArray(request("/items",null));persist();runOnUiThread(this::notifyDue);}
                runOnUiThread(this::render);
            }catch(Exception error){
                runOnUiThread(()->Toast.makeText(this,"Sync failed. Check sign-in and connection.",Toast.LENGTH_LONG).show());
            }finally{runOnUiThread(()->busy=false);}
        }).start();
    }
}
