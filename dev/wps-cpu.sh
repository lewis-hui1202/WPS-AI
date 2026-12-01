#!/usr/bin/env bash
# 采样 WPS / 文小舟插件的「瞬时」CPU 占用。
#
# 为什么不用 ps 的 %CPU：ps 给的是「进程启动至今的平均值」，重载面板后要很久才
# 收敛，看不出某一刻到底是谁在烧 CPU。这里直接读 /proc/<pid>/stat 的 utime+stime
# 做差分，得到采样窗口内的真实占用。
#
# 用法：
#   ./dev/wps-cpu.sh              # 窗口 2s，采 5 次
#   ./dev/wps-cpu.sh 3 10         # 窗口 3s，采 10 次
#   ./dev/wps-cpu.sh 2 5 --detail # 每个进程单独一行（默认按类别合并）
#
# 典型用法：面板里 Ctrl+R 重载，然后跑这个脚本看空闲基线；
# 期间再做点模型下拉 / 点齿轮 / 点输入框打字，对比数字。
#
# 读法注意：
#   - "面板renderer" 是所有 CEF renderer 的合计，其中固定有一个 ~70MB 的 Chromium
#     预热备用 renderer（无窗口、CPU 0%），所以空闲时内存不会掉到 0；它不是泄漏。
#   - "JSAPI桥" 是 libjsapibrowser.so 宿主进程（加载项 JS + COM 桥 + KCEF 消息泵）。
#     面板关掉后它也一直活着（常驻窗格的代价），空闲时仍有几个百分点，别当成页面在轮询 ——
#     页面侧轮询有没有停，看 debug.log 的 pane: hidden-probe-stats。

set -u

WINDOW="${1:-2}"
COUNT="${2:-5}"
DETAIL=0
case "${3:-}" in
  --detail|-d) DETAIL=1 ;;
esac

CLK=$(getconf CLK_TCK 2>/dev/null || echo 100)

if ! [[ "$WINDOW" =~ ^[0-9]+$ ]] || (( WINDOW < 1 )); then
  echo "窗口秒数必须是 >=1 的整数" >&2
  exit 2
fi
if ! [[ "$COUNT" =~ ^[0-9]+$ ]] || (( COUNT < 1 )); then
  echo "采样次数必须是 >=1 的整数" >&2
  exit 2
fi

# 读 utime+stime（单位：时钟滴答）。comm 里可能带空格/括号，所以按最后一个 ')' 切。
read_ticks() {
  local stat
  stat=$(cat "/proc/$1/stat" 2>/dev/null) || return 1
  awk '{ n = split($0, a, ")"); split(a[n], f, " "); print f[12] + f[13] }' <<<"$stat"
}

read_rss_kb() {
  awk '/^VmRSS:/{print $2; exit}' "/proc/$1/status" 2>/dev/null || echo 0
}

# 找出目标进程：输出 "<类别> <pid>"
find_procs() {
  ps -eo pid=,args= 2>/dev/null | awk '
    /promecefpluginhost/ && /--type=renderer/    { print "面板renderer", $1; next }
    /promecefpluginhost/ && /--type=gpu-process/ { print "GPU", $1; next }
    /promecefpluginhost/ && /--type=utility/     { print "网络utility", $1; next }
    /libjsapibrowser\.so/                        { print "JSAPI桥", $1; next }
    /office6\/wps[ ]/                            { print "WPS主进程", $1; next }
  '
}

pct() { # $1 = 窗口内滴答差
  awk -v d="$1" -v w="$WINDOW" -v c="$CLK" 'BEGIN { printf "%.1f", (d / c) / w * 100 }'
}

declare -A LABEL=() PREV=()
while read -r label pid; do
  [ -z "${pid:-}" ] && continue
  ticks=$(read_ticks "$pid") || continue
  LABEL[$pid]=$label
  PREV[$pid]=$ticks
done < <(find_procs)

if (( ${#LABEL[@]} == 0 )); then
  echo "没找到运行中的 WPS 进程（先打开 WPS / 插件面板再跑）。" >&2
  exit 1
fi

printf '采样窗口 %ss × %s 次（Ctrl+C 结束）\n\n' "$WINDOW" "$COUNT"

if (( DETAIL )); then
  printf '%-10s %-14s %-8s %8s %10s\n' "时间" "进程" "PID" "CPU%" "内存"
else
  printf '%-10s %12s %10s %10s %8s %10s\n' "时间" "面板renderer" "JSAPI桥" "WPS主进程" "GPU" "renderer内存"
fi

declare -A SUM=() N=()
for label in "面板renderer" "JSAPI桥" "WPS主进程" "GPU"; do
  SUM[$label]=0
  N[$label]=0
done

summary() {
  (( DETAIL )) && return 0
  echo
  printf '平均：'
  for l in "面板renderer" "JSAPI桥" "WPS主进程" "GPU"; do
    n=${N[$l]:-0}
    (( n > 0 )) && printf ' %s=%s%%' "$l" "$(pct "$(( SUM[$l] / n ))")"
  done
  echo
}
trap 'summary; echo "（已中断）"; exit 130' INT

for (( i = 1; i <= COUNT; i++ )); do
  # 每轮重新扫描：设置窗口 / 子进程可能中途出现或退出
  declare -A CUR=()
  live=()
  while read -r label pid; do
    [ -z "${pid:-}" ] && continue
    t=$(read_ticks "$pid") || continue
    LABEL[$pid]=$label
    CUR[$pid]=$t
    live+=("$pid")
  done < <(find_procs)

  sleep "$WINDOW"

  declare -A DELTA=() RSS=() ACC=()
  for pid in "${live[@]}"; do
    after=$(read_ticks "$pid") || continue
    before=${CUR[$pid]:-${PREV[$pid]:-}}
    [ -z "$before" ] && continue
    DELTA[$pid]=$(( after - before ))
    RSS[$pid]=$(read_rss_kb "$pid")
    l=${LABEL[$pid]:-?}
    ACC[$l]=$(( ${ACC[$l]:-0} + DELTA[$pid] ))
  done

  ts=$(date +%H:%M:%S)
  if (( DETAIL )); then
    for pid in "${live[@]}"; do
      [ -z "${DELTA[$pid]:-}" ] && continue
      printf '%-10s %-14s %-8s %7s%% %7s MB\n' \
        "$ts" "${LABEL[$pid]:-?}" "$pid" "$(pct "${DELTA[$pid]}")" "$(( ${RSS[$pid]:-0} / 1024 ))"
    done
  else
    rss=0
    for pid in "${live[@]}"; do
      [ "${LABEL[$pid]:-}" = "面板renderer" ] || continue
      rss=$(( rss + ${RSS[$pid]:-0} ))
    done
    printf '%-10s %11s%% %9s%% %9s%% %7s%% %7s MB\n' \
      "$ts" \
      "$(pct "${ACC[面板renderer]:-0}")" \
      "$(pct "${ACC[JSAPI桥]:-0}")" \
      "$(pct "${ACC[WPS主进程]:-0}")" \
      "$(pct "${ACC[GPU]:-0}")" \
      "$(( rss / 1024 ))"
    for l in "面板renderer" "JSAPI桥" "WPS主进程" "GPU"; do
      SUM[$l]=$(( ${SUM[$l]:-0} + ${ACC[$l]:-0} ))
      N[$l]=$(( ${N[$l]:-0} + 1 ))
    done
  fi
done

summary
echo
echo "提示：面板空闲时「面板renderer」应在个位数；做交互时短暂升高属正常。"
echo "      「JSAPI桥」若长期 >20%，说明还有 COM 轮询在空转（把这份输出发给维护者）。"
