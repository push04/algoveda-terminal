package `in`.algoveda.core

import kotlin.math.ln

/** One share-day that passes the rules: what was known by the next morning, and what that day then did. */
class Row(val s: String, val day: Int, val next: Int, val x: DoubleArray, val y: Double)

class Inputs(val names: List<String>, val rows: List<Row>)

/**
 * The port of panel() in research_py/quant/intraday.py: the same inputs, in the same order, made one share at a time
 * so that a phone can hold it. android/core/src/test compares it with what the Python makes of the same files.
 */
object Panel {
    private val WORLD = listOf("SP500", "NASDAQ", "USVIX", "NIKKEI", "HANGSENG", "CRUDE", "GOLD", "USDINR", "COPPER", "ALUMINIUM", "ZINC")
    private val METALS = listOf("COPPER", "ALUMINIUM", "ZINC")

    private val KINDS: List<Pair<String, (String, String) -> Boolean>> = listOf(
        "Order win" to finds("bagging|receiving of orders|letter of award|letter of intent|order worth|order valued|new order", both = true),
        "Results" to { desc: String, both: String -> "financial result" in desc || ("outcome of board" in desc && "result" in both) },
        "Acquisition or merger" to finds("acquisition|amalgamation|merger|scheme of arrangement"),
        "Buyback" to finds("buy ?back"),
        "Bonus or split" to finds("bonus|split"),
        "Credit rating" to finds("credit rating"),
        "Approval or launch" to finds("usfda|regulatory approval|product launch|commissioning", both = true),
        "Press release" to finds("press release"),
    )

    private fun finds(pattern: String, both: Boolean = false): (String, String) -> Boolean {
        val r = Regex(pattern)
        return { desc, all -> r.containsMatchIn(if (both) all else desc) }
    }

    fun kind(desc: String, text: String): String {
        val d = desc.lowercase()
        val all = "$desc $text".lowercase()
        return KINDS.firstOrNull { it.second(d, all) }?.first ?: "Other"
    }

    /** The size of a split or bonus on this day, 1 on any other: the port of unsplit() in short_open.py. */
    private fun step(b: Bar): Double {
        val step = b.o / b.prev
        return if (b.prev > 0 && (step < 0.7 || step > 1.4)) step else 1.0
    }

    /** By share and day, one row for each. */
    private fun tidy(bars: List<Bar>): Map<String, List<Bar>> = bars.groupBy { cleanSymbol(it.s) }.toSortedMap().mapValues { (_, own) -> own.sortedBy { it.day }.distinctBy { it.day } }

    /** The running size of a share's splits. */
    private fun splits(b: List<Bar>): DoubleArray { var k = 1.0; return DoubleArray(b.size) { k *= step(b[it]); k } }

    /** Shares in the order of their symbols, in groups of about `atATime` days of prices each. */
    private fun groups(shares: Map<String, Int>, atATime: Int): List<Set<String>> {
        val out = ArrayList<Set<String>>()
        var group = HashSet<String>()
        var days = 0
        for (s in shares.keys.sorted()) {
            group.add(s)
            days += shares.getValue(s)
            if (days >= atATime) { out.add(group); group = HashSet(); days = 0 }
        }
        if (group.isNotEmpty()) out.add(group)
        return out
    }

    private class Quick(val gap: DoubleArray, val day: DoubleArray, val r: DoubleArray, val turnover: DoubleArray)

    private fun prev(b: Bar) = b.prev * step(b)

    private fun quick(b: List<Bar>) = Quick(
        DoubleArray(b.size) { (b[it].o / prev(b[it]) - 1) * 100 }, DoubleArray(b.size) { (b[it].c / b[it].o - 1) * 100 },
        DoubleArray(b.size) { ln(b[it].c / prev(b[it])).coerceIn(-0.25, 0.25) }, Roll.mean(DoubleArray(b.size) { b[it].value }, 20, 10))

    /** Everything in memory in, every row out: for tests and small jobs. */
    fun make(bars: List<Bar>, delivery: Map<Pair<String, Int>, Double>, filings: List<Filing>, deals: List<Deal>, world: Map<String, Series>, today: Int? = null): Inputs {
        val rows = ArrayList<Row>()
        val names = stream(Held(bars, delivery), filings, deals, world, today) { rows.add(it) }
        return Inputs(names, rows)
    }

    /**
     * Gives `out` one row after another, by share and then day, and returns the inputs' names. Only `atATime` days of
     * prices are held at once. `today`: the morning a forecast is wanted for; the newest day's rows are then kept
     * although nothing followed.
     */
    fun stream(source: Source, filings: List<Filing>, deals: List<Deal>, world: Map<String, Series>, today: Int? = null, atATime: Int = 250_000, out: (Row) -> Unit): List<String> {
        val calendar = source.calendar()
        val place = HashMap<Int, Int>(calendar.size * 2).apply { calendar.forEachIndexed { i, d -> put(d, i) } }
        val newest = calendar.last()
        val groups = groups(source.shares(), atATime)
        fun next(b: List<Bar>, i: Int): Int? = if (today != null && b[i].day == newest) today else b.getOrNull(i + 1)?.day

        // a first pass: what the whole market did each day, among shares trading at least 5 crore a day, and which filings count
        val gaps = Array(calendar.size) { Numbers() }
        val days = Array(calendar.size) { Numbers() }
        val returns = Array(calendar.size) { Numbers() }
        val theirs = filings.groupBy { cleanSymbol(it.symbol) }
        val flags = HashMap<String, HashMap<Int, HashMap<String, Int>>>()
        val present = sortedSetOf<String>()
        for (group in groups) {
            for ((s, b) in tidy(source.bars(group))) {
                val q = quick(b)
                for (i in b.indices) if (q.turnover[i] >= 5e7) {
                    val at = place.getValue(b[i].day)
                    returns[at].add(q.r[i]); gaps[at].add(q.gap[i]); days[at].add(q.day[i])
                }
                // filings made between a day's close and the next morning's auction
                val own = theirs[s] ?: continue
                val rowOf = HashMap<Int, Int>(b.size * 2).apply { b.forEachIndexed { i, bar -> put(bar.day, i) } }
                for (f in own) {
                    val filed = f.at ?: continue
                    var i = java.util.Arrays.binarySearch(calendar, Math.floorDiv(filed - (15 * 3600 + 30 * 60), 86400L).toInt())
                    if (i < 0) i = -i - 2
                    if (i < 0) continue
                    val row = rowOf[calendar[i]] ?: continue
                    val following = next(b, row) ?: continue
                    if (filed >= following * 86400L + 9 * 3600) continue
                    present.add(f.kind)
                    flags.getOrPut(s) { HashMap() }.getOrPut(calendar[i]) { HashMap() }.merge(f.kind, 1, Int::plus)
                }
            }
        }
        val marketReturn = DoubleArray(calendar.size) { returns[it].median() }
        val marketGap = DoubleArray(calendar.size) { gaps[it].median() }
        val marketDay = DoubleArray(calendar.size) { days[it].median() }
        val filed = present.toList()

        val names = WORLD.filter { it in world }
        val abroad = names.associateWith { onCalendar(world.getValue(it), calendar) }
        val metals = METALS.filter { it in world }

        val net = HashMap<Pair<String, Int>, Pair<Double, Int>>()
        for (d in deals) {
            val amount = d.qty * d.price * if (d.side.uppercase().startsWith("B")) 1 else -1
            net.merge(cleanSymbol(d.symbol) to d.day, amount to 1) { a, b -> a.first + b.first to a.second + b.second }
        }

        val inputs = buildList {
            addAll(listOf("gap0", "day0"))
            for (n in intArrayOf(5, 20, 60)) addAll(listOf("ret$n", "gapavg$n", "dayavg$n"))
            addAll(listOf("vol20", "turnover", "vol_x", "size_x", "range", "place", "close_last", "r1", "high60", "deliv", "deliv_x", "mkt_r", "mkt_gap0", "mkt_day0"))
            addAll(names)
            addAll(metals.map { "push_$it" })
            addAll(filed.indices.map { "f$it" })
            addAll(listOf("deal_net", "deals"))
        }

        for (group in groups) {
        val delivery = source.delivery(group)
        for ((s, b) in tidy(source.bars(group))) {
            val size = b.size
            val q = quick(b)
            val columns = ArrayList<DoubleArray>(inputs.size)
            fun column(f: (Int) -> Double) = DoubleArray(size, f).also { columns.add(it) }
            column { q.gap[it] }
            column { q.day[it] }
            for (n in intArrayOf(5, 20, 60)) {
                val least = maxOf(3, n / 2)
                columns.add(Roll.sum(q.r, n, least)); columns.add(Roll.mean(q.gap, n, least)); columns.add(Roll.mean(q.day, n, least))
            }
            val split = splits(b)
            val qty = DoubleArray(size) { b[it].qty * split[it] }
            val trades = DoubleArray(size) { b[it].n }
            columns.add(Roll.std(q.r, 20, 10))
            columns.add(q.turnover)
            val usual = Roll.median(qty, 20, 10)
            column { qty[it] / usual[it] }
            val qtySum = Roll.sum(qty, 20, 10)
            val tradeSum = Roll.sum(trades, 20, 10)
            column { (qty[it] / trades[it]) / qtySum[it] * tradeSum[it] }
            column { (b[it].h - b[it].l) / prev(b[it]) * 100 }
            column { val wide = b[it].h - b[it].l; if (wide == 0.0) Double.NaN else (b[it].c - b[it].l) / wide }
            column { (b[it].c / b[it].last - 1) * 100 }
            column { q.r[it] }
            val high = Roll.max(DoubleArray(size) { b[it].h / split[it] }, 60, 30)
            column { b[it].c / split[it] / high[it] - 1 }
            val deliv = column { delivery[s to b[it].day] ?: Double.NaN }
            val delivUsual = Roll.median(deliv, 20, 5)
            column { deliv[it] - delivUsual[it] }
            val cal = IntArray(size) { place.getValue(b[it].day) }
            column { marketReturn[cal[it]] }
            column { marketGap[cal[it]] }
            column { marketDay[cal[it]] }
            for (name in names) { val v = abroad.getValue(name); column { v[cal[it]] } }

            // each share's own past response to the metal, times what the metal did
            for (name in metals) {
                val v = abroad.getValue(name)
                val used = IntArray(size)
                val x = DoubleArray(size)
                val y = DoubleArray(size)
                var k = 0
                for (i in 0 until size) {
                    val before = if (cal[i] > 0) v[cal[i] - 1] else Double.NaN
                    val own = q.gap[i] - marketGap[cal[i]]
                    if (before.isFinite() && own.isFinite()) { used[k] = i; x[k] = before; y[k] = own; k++ }
                }
                val xs = x.copyOf(k)
                val ys = y.copyOf(k)
                val mx = Roll.mean(xs, 250, 120)
                val my = Roll.mean(ys, 250, 120)
                val mxy = Roll.mean(DoubleArray(k) { xs[it] * ys[it] }, 250, 120)
                val mxx = Roll.mean(DoubleArray(k) { xs[it] * xs[it] }, 250, 120)
                val push = column { Double.NaN }
                for (j in 0 until k) push[used[j]] = (mxy[j] - mx[j] * my[j]) / (mxx[j] - mx[j] * mx[j]) * v[cal[used[j]]]
            }

            val own = flags[s]
            for (kind in filed) column { (own?.get(b[it].day)?.get(kind) ?: 0).toDouble() }
            column { val d = net[s to b[it].day]; if (d == null) 0.0 else (d.first / q.turnover[it]).let { v -> if (v.isNaN()) 0.0 else v } }
            column { (net[s to b[it].day]?.second ?: 0).toDouble() }

            for (i in 0 until size) {
                val following = next(b, i) ?: continue
                val series = if (today != null && b[i].day == newest) b[i].series else b.getOrNull(i + 1)?.series
                if (!(q.turnover[i] >= 5e7) || !(prev(b[i]) >= 20) || series != "EQ" || following - b[i].day > 7) continue
                val after = b.getOrNull(i + 1)
                val y = if (after == null) Double.NaN else ((after.c / after.o - 1) * 100).coerceIn(-20.0, 20.0)
                if (y.isNaN() && !(today != null && following == today)) continue
                out(Row(s, b[i].day, following, DoubleArray(columns.size) { columns[it][i] }, y))
            }
        }
        }
        return inputs
    }

    /** A world series as per cent changes on this market's days; their holidays carry the last figure for up to four. */
    private fun onCalendar(series: Series, calendar: IntArray): DoubleArray {
        val change = java.util.TreeMap<Int, Double>()
        for (i in series.days.indices) {
            val move = if (i == 0) Double.NaN else (series.close[i] / series.close[i - 1] - 1) * 100
            if (series.days[i] !in change) change[series.days[i]] = move
        }
        var from: Int? = null
        var carried = 0
        return DoubleArray(calendar.size) { i ->
            val found = change.floorEntry(calendar[i])
            if (found == null) Double.NaN
            else if (found.key == calendar[i]) { from = found.key; carried = 0; found.value }
            else {
                if (from != found.key) { from = found.key; carried = 0 }
                carried++
                if (carried <= 4) found.value else Double.NaN
            }
        }
    }

    private class Numbers {
        private var held = DoubleArray(16)
        private var count = 0
        fun add(v: Double) {
            if (!v.isFinite()) return
            if (count == held.size) held = held.copyOf(count * 2)
            held[count++] = v
        }
        fun median() = if (count == 0) Double.NaN else Roll.middle(held, count)
    }
}
