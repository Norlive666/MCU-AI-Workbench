package io.github.norlive666.wiring

import android.content.pm.PackageManager
import androidx.compose.runtime.*
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.*
import okhttp3.*
import org.json.JSONArray
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.TimeUnit

const val repository="Norlive666/MCU-AI-Workbench"
data class Release(val code:String,val url:String,val size:Long,val notes:String,val digest:String)
fun findRelease(list:JSONArray,current:String):Release? {
    fun rank(v:String)=v.split(".").fold(0L){a,b->a*100000+b.toInt()}
    return list.objects { r->
        if(r.optBoolean("draft") || r.optBoolean("prerelease")) return@objects null
        val tag=r.optString("tag_name")
        val v=Regex("wiring-android-([0-9]{1,4}\\.[0-9]{1,4}\\.[0-9]{1,4})").matchEntire(tag)?.groupValues?.get(1) ?: return@objects null
        val name="mcu-wiring-$v.apk"
        val asset=r.getJSONArray("assets").objects{it}.firstOrNull{it.optString("name")==name && it.optString("state")=="uploaded"} ?: return@objects null
        if(rank(v)<=rank(current))return@objects null
        Release(v,"https://github.com/$repository/releases/download/$tag/$name",asset.getLong("size"),r.optString("body"),asset.optString("digest"))
    }.filterNotNull().maxByOrNull{rank(it.code)}
}
class Updates(private val host:MainActivity) {
    private val http=OkHttpClient.Builder().connectTimeout(10,TimeUnit.SECONDS).readTimeout(20,TimeUnit.SECONDS).build()
    var checking by mutableStateOf(false)
    var release by mutableStateOf<Release?>(null)
    var progress by mutableFloatStateOf(-1f)
    var ready by mutableStateOf(false)
    private var job:Job?=null
    private var call:Call?=null
    private val apk get()=File(host.cacheDir,"outbox/update.apk")
    fun check(manual:Boolean) {
        if(checking || job?.isActive==true)return
        checking=true
        host.lifecycleScope.launch {
            try {
                val found=withContext(Dispatchers.IO){
                    val req=Request.Builder().url("https://api.github.com/repos/$repository/releases?per_page=50").build()
                    http.newCall(req).execute().use {
                        require(it.isSuccessful)
                        findRelease(JSONArray(it.body!!.string()),BuildConfig.VERSION_NAME)
                    }
                }
                release=found;ready=false
                if(manual && found==null)host.say("未发现更高版本的安卓安装包")
            } catch(e:Exception){if(manual)host.say("检查失败，请稍后重试")}
            finally{checking=false}
        }
    }
    fun cancel(){job?.cancel();call?.cancel()}
    fun download(){
        val r=release ?: return
        if(job?.isActive==true)return
        progress=0f
        job=host.lifecycleScope.launch {
            try {
                withContext(Dispatchers.IO) {
                    val request=http.newCall(Request.Builder().url(r.url).build())
                    call=request
                    ensureActive()
                    val hash=MessageDigest.getInstance("SHA-256")
                    require(r.size in 1..150_000_000)
                    apk.parentFile!!.mkdirs()
                    request.execute().use { response->
                        require(response.isSuccessful && response.request.url.isHttps)
                        val stream=response.body!!.byteStream()
                        apk.outputStream().use{out->
                            val buf=ByteArray(65536);var count=0L
                            while(true){
                                ensureActive()
                                val n=stream.read(buf);if(n<0)break
                                count+=n;require(count<=r.size)
                                hash.update(buf,0,n);out.write(buf,0,n)
                                progress=count.toFloat()/r.size
                            }
                            require(count==r.size){"安装包下载不完整"}
                        }
                    }
                    if(r.digest.startsWith("sha256:")) require(r.digest=="sha256:"+hash.digest().joinToString(""){"%02x".format(it)}){"校验失败"}
                    @Suppress("DEPRECATION")
                    val archive=host.packageManager.getPackageArchiveInfo(apk.path,PackageManager.GET_SIGNATURES)
                    @Suppress("DEPRECATION")
                    val local=host.packageManager.getPackageInfo(host.packageName,PackageManager.GET_SIGNATURES)
                    @Suppress("DEPRECATION")
                    require(archive!=null && archive.packageName==host.packageName && archive.versionName==r.code &&
                        archive.versionCode>local.versionCode && !local.signatures.isNullOrEmpty() &&
                        local.signatures.contentEquals(archive.signatures)){"安装包版本或签名不匹配"}
                }
                ready=true
            }catch(e:Exception){
                apk.delete()
                if(isActive)host.say("下载或校验失败，请稍后重试")
            }finally{progress=-1f;call=null}
        }
    }
    fun install(){
        if(ready && apk.exists()) runCatching{host.install(apk)}.onFailure{host.say("无法启动系统安装器")}
        else {ready=false;host.say("安装文件已清理，请重新下载")}
    }
}
