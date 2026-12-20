package io.github.norlive666.wiring

import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

fun id() = UUID.randomUUID().toString()
val directions = linkedMapOf("in" to "输入","out" to "输出","signal" to "信号线")
val wireColors = linkedMapOf("电源" to 0xE78932, "CAN" to 0x4379DC, "UART" to 0x199E76, "SPI" to 0x985AD9, "PWM" to 0xD6A513,"I²C" to 0x138DA1,"GPIO" to 0x677788)
data class Port(val name:String, val kind:String = "signal", val type:String = if(kind=="signal") "CAN" else "电源", val id:String=id())
data class Block(val name:String, val ports:List<Port> = emptyList(), val x:Float=80f, val y:Float=80f, val id:String=id(),
                 val binding:String?=null, val identity:String?=null) {
    fun fresh(title:String=name) = Block(title, ports.map{it.copy(id=id())})
    val height get() = 90f + ports.size*44f
}
data class Wire(val number:String,val from:String,val to:String,val id:String=id())
data class End(val block:Block,val port:Port) { val title get()=block.name+" · "+port.name }
fun label(s:String,max:Int=60):String {
    require(s.isNotBlank() && s==s.trim() && s.length<=max && s.none{it.code<32}){"请输入 1～$max 个有效字符，首尾不能留空"}
    return s
}
fun uniqueName(base:String, existing:Collection<String>):String {
    if(base !in existing) return base
    var i=2
    while(base.take(54)+" "+i in existing) i++
    return base.take(54)+" "+i
}
data class Graph(val modules:List<Block> = emptyList(), val wires:List<Wire> = emptyList(),val types:List<String> = emptyList()) {
    val ends by lazy { modules.flatMap{m->m.ports.map{it.id to End(m,it)}}.toMap() }
    fun check(): Graph {
        val ids=mutableSetOf<String>()
        fun checkId(s:String) { require(ids.add(label(s))){"存在重复标识"} }
        val names=mutableSetOf<String>()
        val bindings=mutableSetOf<String>()
        require(types.map{label(it,32).lowercase()}.distinct().size==types.size){"接口类型重复"}
        modules.forEach { m ->
            checkId(m.id)
            require(names.add(label(m.name))){"模块名重复"}
            require(m.x in 0f..100000f && m.y.isFinite()){"模块位置超出范围"}
            m.binding?.let{require(it.matches(Regex("(motors|devices|buses):[0-9]+")) && m.identity!=null && bindings.add(it)){"设备绑定无效或重复"}}
            val ports=mutableSetOf<Pair<String,String>>()
            m.ports.forEach { p ->
                checkId(p.id); label(p.type,32)
                require(p.kind in directions && ports.add(p.kind to label(p.name))){"接口方向无效或同方向存在重名接口"}
            }
        }
        val numbers=mutableSetOf<String>()
        val inputs=mutableSetOf<String>()
        val pairs=mutableSetOf<Set<String>>()
        wires.forEach { w ->
            checkId(w.id)
            require(numbers.add(label(w.number,16))){"线号重复，请更换编号"}
            val a=ends[w.from]; val b=ends[w.to]
            require(a!=null && b!=null && a.block.id!=b.block.id){"请选择不同模块的两个接口"}
            require(a.port.type.equals(b.port.type,true)){"接口类型不匹配"}
            if(a.port.kind=="out" && b.port.kind=="in") require(inputs.add(w.to)){"该输入已有连接"}
            else require(a.port.kind=="signal" && b.port.kind=="signal"){"输出接输入，信号线接同类型信号线"}
            require(pairs.add(setOf(w.from,w.to))){"这两个接口已有连线"}
        }
        return this
    }
    fun between(a:String,b:String)=wires.firstOrNull{(it.from==a && it.to==b) || (it.from==b && it.to==a)}
    fun compatible(a:String,b:String):Boolean {
        val first=ends[a] ?: return false
        val second=ends[b] ?: return false
        if(first.block.id==second.block.id || !first.port.type.equals(second.port.type,true))return false
        val x=first.port.kind; val y=second.port.kind
        if(x=="signal" && y=="signal")return between(a,b)==null
        if(!((x=="out" && y=="in") || (x=="in" && y=="out")))return false
        return wires.none{it.to==if(x=="in")a else b}
    }
    fun connect(a:String,b:String,number:String):Graph {
        val pair=if(ends[a]?.port?.kind=="in") b to a else a to b
        return copy(wires=wires+Wire(number,pair.first,pair.second)).check()
    }
    fun nextNumber() = generateSequence(1){it+1}.first{n->wires.none{it.number==n.toString()}}.toString()
    fun replace(m:Block):Graph {
        val updated=modules.map{if(it.id==m.id)m else it}
        val all=(types+m.ports.map{it.type}.filterNot{t->wireColors.keys.any{it.equals(t,true)}}).distinctBy{it.lowercase()}
        return copy(modules=updated,types=all).prune()
    }
    fun prune()=copy(wires=wires.filter{it.from in ends && it.to in ends})
    fun add(template:Block,count:Int=1):Graph {
        var next=this
        repeat(count) {
            val title=uniqueName(template.name,next.modules.map{it.name})
            var i=0
            var m:Block
            do {
                m=template.fresh(title).copy(x=80f+i%2*340f,y=80f+i/2*260f); i++
            } while(next.modules.any{it.x<m.x+260 && it.x+260>m.x && it.y<m.y+m.height+38 && it.y+it.height+38>m.y})
            next=next.copy(modules=next.modules+m).replace(m)
        }
        return next.check()
    }
    // Workbench 0.3.1 accepts only 0..100000. Keep local projects and backups in world coordinates.
    fun forDesktop():Graph {
        val top=modules.minOfOrNull{it.y} ?: return this
        val bottom=modules.maxOf{it.y}
        if(top>=0f && bottom<=100000f)return this
        val span=bottom.toDouble()-top
        val margin=((100000.0-span)/2).coerceIn(0.0,64.0)
        val scale=if(span>100000.0)100000.0/span else 1.0
        return copy(modules=modules.map{it.copy(y=(margin+(it.y.toDouble()-top)*scale).toFloat())})
    }
    fun csv():String {
        fun field(text:String)="\"" + (if(text.firstOrNull() in listOf('=','-','+','@')) "'" else "") + text.replace("\"","\"\"") + "\""
        return "\uFEFF线号,类型,起点,终点\r\n"+wires.joinToString("") {
            val a=ends.getValue(it.from); val b=ends.getValue(it.to)
            listOf(it.number,a.port.type,a.title,b.title).joinToString(",",postfix="\r\n",transform=::field)
        }
    }
}
private fun JSONObject.string(key:String) = get(key) as? String ?: error("无效字段：$key")
fun <T> JSONArray.objects(fn:(JSONObject)->T) = (0 until length()).map{fn(getJSONObject(it))}
fun Block.json() = JSONObject().put("id",id).put("name",name).put("x",x.toDouble()).put("y",y.toDouble())
    .put("binding",binding).put("identity",identity).put("ports",JSONArray(ports.map{
        JSONObject().put("id",it.id).put("name",it.name).put("kind",it.kind).put("type",it.type)
    }))
fun Graph.json() = JSONObject().put("version",1).put("types",JSONArray(types)).put("modules", JSONArray(modules.map{it.json()}))
    .put("wires", JSONArray(wires.map{ JSONObject().put("id",it.id).put("number",it.number).put("from",it.from).put("to",it.to) }))
fun parseBlock(m:JSONObject) = Block(m.string("name"),m.getJSONArray("ports").objects{
    Port(it.string("name"),it.string("kind"),it.string("type"),it.string("id"))
},(m.get("x") as Number).toFloat(),(m.get("y") as Number).toFloat(),m.string("id"),
    if(m.isNull("binding")) null else m.string("binding"), if(m.isNull("identity")) null else m.string("identity"))
fun parseGraph(o:JSONObject):Graph {
    require(o.get("version")==1){"请选择版本 1 的线束 JSON"}
    val types=o.getJSONArray("types")
    return Graph(o.getJSONArray("modules").objects(::parseBlock),
        o.getJSONArray("wires").objects{ Wire(it.string("number"),it.string("from"),it.string("to"),it.string("id")) },
        (0 until types.length()).map{types.get(it) as String}).check()
}
