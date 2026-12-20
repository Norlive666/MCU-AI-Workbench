package io.github.norlive666.wiring

import android.graphics.*
import kotlin.math.*

const val WIDTH=224f
data class Camera(val x:Float,val y:Float,val zoom:Float)
data class Pin(val x:Float,val y:Float,val side:Int)
data class Route(val wire:Wire,val path:Path,val bounds:RectF,val badge:PointF,val half:Float)
data class Hit(val kind:String,val id:String)
private fun length(a:PointF,b:PointF)=abs(a.x-b.x)+abs(a.y-b.y)
class Layout(val g:Graph) {
    val pins=g.ends.mapValues{(key,e)->
        val m=e.block
        val input=e.port.kind=="in" || e.port.kind=="signal" && g.wires.any{
            (it.from==key || it.to==key) && g.ends.getValue(if(it.from==key) it.to else it.from).block.x+WIDTH<m.x
        }
        Pin(m.x+if(input)0f else WIDTH,m.y+71+44*m.ports.indexOf(e.port),if(input)-1 else 1)
    }
    private val obstacles=g.modules.map{RectF(it.x-10,it.y-10,it.x+WIDTH+10,it.y+it.height+10)}
    private fun penalty(a:PointF,b:PointF):Float {
        val left=min(a.x,b.x); val top=min(a.y,b.y)
        val right=max(a.x,b.x); val bottom=max(a.y,b.y)
        return if(obstacles.any{left<it.right && right>it.left && top<it.bottom && bottom>it.top}) 1000000f else 0f
    }
    private fun route(a:Pin,b:Pin,lane:Float):Path {
        val dx=(b.x-a.x)*a.side
        val sameSide=a.side==b.side
        if ((!sameSide && dx>0) || (sameSide && abs(b.y-a.y)>30)) {
            // Match the desktop cubic for facing pins. Fan out stacked connections.
            val bend=if(sameSide) lane*1.4f+abs(dx)*.7f else max(35f,dx*.54f)
            val curve=Path().apply{
                moveTo(a.x,a.y)
                cubicTo(a.x+a.side*bend,a.y,b.x+b.side*bend,b.y,b.x,b.y)
            }
            val measure=PathMeasure(curve,false)
            val xy=FloatArray(2)
            val steps=(measure.length/10).toInt().coerceIn(2,160)
            val blocked=(1 until steps).any{i->
                measure.getPosTan(measure.length*i/steps,xy,null)
                obstacles.any{xy[0]>it.left+10 && xy[0]<it.right-10 && xy[1]>it.top+10 && xy[1]<it.bottom-10}
            }
            if(!blocked)return curve
        }
        // Route around intervening modules and ease each corner into the next segment.
        val space=if((b.x-a.x)*a.side>0 && a.side!=b.side) min(lane,abs(b.x-a.x)/2) else lane
        val p=PointF(a.x+a.side*space,a.y); val q=PointF(b.x+b.side*space,b.y)
        val routes=mutableListOf<List<PointF>>()
        fun viaY(y:Float) { routes+=listOf(p,PointF(p.x,y),PointF(q.x,y),q) }
        fun viaX(x:Float) { routes+=listOf(p,PointF(x,p.y),PointF(x,q.y),q) }
        viaX((p.x+q.x)/2);viaY((p.y+q.y)/2)
        viaX(p.x);viaX(q.x)
        fun best()=routes.minBy{points->points.zipWithNext().sumOf{(u,v)->(length(u,v)+penalty(u,v)).toDouble()}}
        var path=best()
        if(path.zipWithNext().any{(u,v)->penalty(u,v)>0}) {
            obstacles.forEach {viaX(it.left-lane);viaX(it.right+lane);viaY(it.bottom+lane);viaY(it.top-lane)}
            path=best()
        }
        val points=mutableListOf(PointF(a.x,a.y))
        for(pt in path+PointF(b.x,b.y))if(pt!=points.last())points.add(pt)
        return Path().apply {
            moveTo(a.x,a.y)
            for(i in 1 until points.lastIndex){
                val prev=points[i-1]; val v=points[i]; val next=points[i+1]
                val radius=minOf(48f,length(prev,v)/2,length(v,next)/2)
                fun offset(x:Float,other:Float)=x+sign(other-x)*radius
                lineTo(offset(v.x,prev.x),offset(v.y,prev.y))
                quadTo(v.x,v.y,offset(v.x,next.x),offset(v.y,next.y))
            }
            lineTo(b.x,b.y)
        }
    }
    val routes=mutableListOf<Route>()
    val bounds=RectF()
    init {
        val usage=mutableMapOf<String,Int>()
        val paths=g.wires.associateWith{w->
            val a=pins.getValue(w.from); val b=pins.getValue(w.to)
            val outside=a.side==b.side
            val sides=listOf(w.from,w.to).map{g.ends.getValue(it).block.id+":"+pins.getValue(it).side+":"+outside}
            val index=sides.maxOf{usage[it]?:0}
            val lane=(if(outside)56f else 30f)+24*index.coerceAtMost(5)
            sides.forEach{usage[it]=index+1}
            route(a,b,lane)
        }
        val samples=paths.mapValues{(_,path)->
            val measure=PathMeasure(path,false)
            val steps=(measure.length/8).toInt().coerceIn(2,256)
            FloatArray(2*(steps+1)).also { points ->
                val xy=FloatArray(2)
                for(i in 0..steps){
                    measure.getPosTan(measure.length*i/steps,xy,null)
                    points[i*2]=xy[0]; points[i*2+1]=xy[1]
                }
            }
        }
        // Short branches have less room to shift their badges than long runs.
        for((w,path) in paths.entries.sortedBy{ samples.getValue(it.key).size }){
            val half=max(18f,w.number.fold(0){n,ch->n+if(ch.code>127)8 else 5}+9f)
            val measure=PathMeasure(path,false)
            val xy=FloatArray(2)
            val pos=listOf(.5f,.45f,.55f,.4f,.6f,.35f,.65f,.3f,.7f,.25f,.75f).map{
                measure.getPosTan(measure.length*it,xy,null)
                PointF(xy[0],xy[1])
            }.minBy{pt->
                val overlap=routes.any{abs(it.badge.x-pt.x)<it.half+half+4 && abs(it.badge.y-pt.y)<36}
                val hidden=obstacles.any{it.intersects(pt.x-half,pt.y-15,pt.x+half,pt.y+15)}
                val crossing=samples.any{(other,points)->other!=w && (points.indices step 2).any{i->
                    abs(points[i]-pt.x)<half+5 && abs(points[i+1]-pt.y)<21
                }}
                when{hidden || overlap -> 2; crossing -> 1; else -> 0}
            }
            val rect=RectF()
            path.computeBounds(rect,false)
            rect.union(pos.x-half,pos.y-15,pos.x+half,pos.y+15)
            routes+=Route(w,path,rect,pos,half)
        }
        g.modules.forEach{bounds.union(it.x,it.y,it.x+WIDTH,it.y+it.height)}
        routes.forEach{bounds.union(it.bounds)}
        bounds.inset(-36f,-36f)
    }
    fun frame(w:Float,h:Float,limit:Float,focus:String?=null):Camera {
        val m=g.modules.find{it.id==focus}
        val r=routes.find{it.wire.id==focus}
        val rect=when {
            m!=null -> RectF(m.x-48,m.y-40,m.x+WIDTH+48,m.y+m.height+40)
            r!=null -> RectF(r.bounds).apply{inset(-60f,-50f)}
            else -> bounds
        }
        val z=minOf(w/rect.width(),h/rect.height(),limit).coerceAtLeast(.0001f)
        return Camera(w/2-rect.centerX()*z,h/2-rect.centerY()*z,z)
    }
    fun hit(x:Float,y:Float):Hit? {
        routes.lastOrNull{abs(it.badge.x-x)<it.half+5 && abs(it.badge.y-y)<19}?.let{return Hit("wire",it.wire.id)}
        for(m in g.modules.asReversed()){
            if(x<m.x-12 || x>m.x+WIDTH+12 || y<m.y || y>m.y+m.height)continue
            if(y-m.y<49)return Hit("module",m.id)
            val idx=((y-m.y-49)/44).toInt()
            return if(idx in m.ports.indices)Hit("port",m.ports[idx].id) else Hit("add",m.id)
        }
        return null
    }

    fun draw(c:Canvas,opts:Options,dark:Boolean=false,armed:String?=null,selected:String?=null){
        val accent=opts.accent or Color.BLACK
        val base=if(dark)0xff222531.toInt() else Color.WHITE
        val ink=if(dark)0xfff0f1fa.toInt() else 0xff27314a.toInt()
        val muted=if(dark)0xffafb4c8.toInt() else 0xff646e83.toInt()
        val stroke=if(dark)0xff414559.toInt() else 0xffdce0eb.toInt()
        val pen=Paint(Paint.ANTI_ALIAS_FLAG)
        fun box(l:Float,t:Float,r:Float,b:Float,col:Int,rad:Float=14f){
            pen.color=col;c.drawRoundRect(l,t,r,b,rad,rad,pen)
        }
        fun text(s:String,x:Float,y:Float,size:Float,col:Int,limit:Float=300f,bold:Boolean=false,center:Boolean=false){
            pen.color=col;pen.textSize=size;pen.isFakeBoldText=bold
            val n=pen.breakText(s,true,limit,null)
            val str=if(n<s.length)s.take((n-1).coerceAtLeast(0))+"…" else s
            c.drawText(str,if(center)x-pen.measureText(str)/2 else x,y,pen)
        }
        fun color(key:String) = opts.color(g.ends.getValue(key).port.type) or Color.BLACK
        pen.style=Paint.Style.STROKE
        pen.strokeCap=Paint.Cap.ROUND
        for(r in routes){
            val active=r.wire.id==selected || armed==r.wire.from || armed==r.wire.to
            pen.strokeWidth=if(active)9f else 6.5f
            pen.color=base
            c.drawPath(r.path,pen)
            pen.strokeWidth=if(active)5f else 2.8f
            pen.color=color(r.wire.from)
            c.drawPath(r.path,pen)
        }
        pen.style=Paint.Style.FILL
        g.modules.forEach {m->
            c.save();c.translate(m.x,m.y)
            val focus=m.id==selected
            val border=if(focus)3f else 1.4f
            box(-border,-border,WIDTH+border,m.height+border,if(focus)accent else stroke,19f)
            box(0f,0f,WIDTH,m.height,base,18f)
            text(m.name,16f,30f,16f,ink,168f,true)
            text("•••",186f,29f,13f,muted)
            m.ports.forEachIndexed{i,p->
                val y=49f+i*44
                val pin=pins.getValue(p.id)
                val connected=armed!=null && g.between(armed,p.id)!=null
                val compatible=armed!=null && (p.id==armed || g.compatible(armed,p.id))
                if(connected || compatible)box(6f,y+1,WIDTH-6,y+43,if(connected)0x38ed5545 else (accent and 0xffffff) or 0x36000000,8f)
                box(12f,y,WIDTH-12,y+1,stroke,0f)
                text(p.name,15f,y+28,14f,ink,120f)
                text(if(p.kind=="signal")p.type else directions[p.kind]+"·"+p.type,137f,y+27,12f,muted,74f)
                pen.color=color(p.id); c.drawCircle(pin.x-m.x, y+22, if(compatible || connected)9f else 6.5f,pen)
                if(g.wires.none{it.from==p.id || it.to==p.id}){pen.color=base;c.drawCircle(pin.x-m.x,y+22,3.5f,pen)}
            }
            text("＋ 添加接口",112f,m.height-15f,13f,accent,180f,true,true)
            c.restore()
        }
        for(r in routes){
            val x=r.badge.x;val y=r.badge.y;val half=r.half
            val col=color(r.wire.from)
            box(x-half-2,y-17,x+half+2,y+17,if(r.wire.id==selected)ink else base,12f)
            box(x-half,y-15,x+half,y+15,col,10f)
            text(r.wire.number,x,y+5,14f,if(Color.luminance(col)>.32f)Color.BLACK else Color.WHITE,half*2-4,true,true)
        }
    }
    fun png(opts:Options):ByteArray {
        require(g.modules.isNotEmpty()){"请先添加模块"}
        val z=minOf(3f,4096f/max(bounds.width(),bounds.height()),sqrt(9000000f/(bounds.width()*bounds.height())))
        val b=Bitmap.createBitmap(ceil(bounds.width()*z).toInt().coerceAtLeast(1),ceil(bounds.height()*z).toInt().coerceAtLeast(1),Bitmap.Config.ARGB_8888)
        return try {
            val c=Canvas(b)
            c.drawColor(0xfff6f7fb.toInt()); c.scale(z,z); c.translate(-bounds.left,-bounds.top)
            draw(c,opts)
            val out=java.io.ByteArrayOutputStream()
            check(b.compress(Bitmap.CompressFormat.PNG,100,out)){"生成图片失败"}
            out.toByteArray()
        } finally { b.recycle() }
    }
}
