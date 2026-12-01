#!/usr/bin/env bash
# 盯住 WPS 面板的 CEF 渲染进程 + /dev/shm，用于定位"反复开关面板后卡死/资源不释放"。
#
# 背景：面板开关几次后会卡死：面板渲染进程 RSS 上 GB、fd 数千，其中绝大多数是
# /dev/shm/.org.chromium.Chromium.*（已删除，每个 2MB）——WPS 给 CEF 传了
# --disable-gpu-compositing，软件合成每帧一块共享内存；泄漏速度可达 ~200 块/秒，
# 最后把 /dev/shm（16G）吃光，面板就再也开不出来、打字也卡。
#
# 用法：
#   ./dev/wps-renderer-watch.sh            # 每 2 秒一行
#   ./dev/wps-renderer-watch.sh 1          # 每 1 秒
#
# 怎么读：
#   panes  = 当前 X 上面板窗口数（WM_CLASS 是 wps，且尺寸落在 400~900 x 500~900 的浮动窗）。
#            点一次"文小舟"按钮它应该 0→1；如果变成 2、3……就是"每次 ShowDialog 都新建窗口，
#            旧的没销毁"（方案 A）。如果始终是 1，说明宿主复用同一个窗口，泄漏来自页面（方案 B）。
#            注意别按标题认：用户文档/思源笔记的标题里也可能带"文小舟"，会误判。
#   shm_G  = /dev/shm 已用（16G 打满就必卡死）。
#   每个渲染进程一行：fds 数 / 里面的 shm 文件数 / RSS。
#   ⚠ renderers 一般恒为 2：一个是真实页面（RSS 较大、可能有 shm/fd），另一个是 Chromium
#     预热的备用 renderer（~70MB、无窗口、无 shm、CPU 0%）。备用进程会随导航被换掉
#     （pid 变、RSS 仍 ~70MB），这**不是**泄漏；判断泄漏看页面那个 renderer 的 RSS/fd/shm
#     是否单调上涨，或看关掉窗口后它的 RSS 是否回落。
#   总用量或某个进程的数字相比上次有变化时打 `*`，方便看出是"开着涨"还是"关掉也涨"。
set -u
interval="${1:-2}"

prev=""
prev_sum=""
while true; do
  shm_used=$(df -m /dev/shm 2>/dev/null | awk 'NR==2{printf "%.1f", $3/1024}')
  shm_size=$(df -m /dev/shm 2>/dev/null | awk 'NR==2{printf "%.0f", $2/1024}')
  # 注意：$3 必须是 promecefpluginhost 这个可执行文件本身，否则 awk 会匹配到自己的命令行
  rows=$(ps -eo pid=,rss=,args= 2>/dev/null \
    | awk '$3 ~ /promecefpluginhost$/ && /--type=renderer/ {print $1, $2}' \
    | sort -k2 -nr)
  nrender=$(printf '%s\n' "$rows" | grep -c . || true)
  # 面板窗口数：不按标题认（用户文档/思源笔记标题里也可能有"文小舟"），改按 WM_CLASS + 尺寸：
  # WPS 的浮动窗格是 class ("wps" "wps")、尺寸 480x750（打开设置临时加宽到 800，用户也可能拖过），
  # 主文档窗口虽然也是 class wps，但是 1700x1100 级，用尺寸区间排除。
  # 只数"已映射（IsViewable）"的：常驻浮动窗格关掉后窗口还在、只是 unmapped，别当成还开着。
  pane_ids=$(xwininfo -root -children 2>/dev/null \
    | awk '/\("wps" "wps"\)/ { id = $1; for (i = 1; i <= NF; i++) if ($i ~ /^[0-9]+x[0-9]+\+/) { split($i, a, "x"); w = a[1] + 0; split(a[2], b, "+"); h = b[1] + 0; if (w >= 400 && w <= 900 && h >= 500 && h <= 900) print id } }')
  panes=0
  for id in $pane_ids; do
    if xwininfo -id "$id" 2>/dev/null | grep -q "Map State: IsViewable"; then panes=$((panes + 1)); fi
  done
  # 兜底信号：WPS 顶层窗口总数（面板标题万一取不到，看这个数也会变）
  wpswins=$(xwininfo -root -children 2>/dev/null | grep -c '("wpsoffice" "wpsoffice")' || true)

  # 安全阀：/dev/shm 快满就停，别把整机拖死
  if [ "${shm_used%.*}" -ge 5 ]; then
    echo "!! /dev/shm 已用 ${shm_used}G，停止采样 —— 关掉面板或重启 WPS 再测"
    exit 0
  fi

  body=""
  tot_fds=0
  tot_shm=0
  while read -r pid rss; do
    [ -z "${pid:-}" ] && continue
    fds=$(ls /proc/"$pid"/fd 2>/dev/null | wc -l)
    [ "${fds:-0}" -eq 0 ] && continue
    shm=$(ls -l /proc/"$pid"/fd 2>/dev/null | grep -c '/dev/shm.*deleted')
    cur_rss=$(awk '/^Rss:/{print $2}' /proc/"$pid"/smaps_rollup 2>/dev/null)
    [ -n "${cur_rss:-}" ] && rss=$cur_rss
    tot_fds=$((tot_fds + fds))
    tot_shm=$((tot_shm + shm))
    line="pid=$pid rss=$((rss / 1024))MB fds=$fds shm=$shm"
    m=" "
    if printf '%s\n' "$prev" | grep -qF "pid=$pid "; then
      old=$(printf '%s\n' "$prev" | grep -F "pid=$pid " | head -1 | sed -E 's/.*fds=([0-9]+) shm=([0-9]+).*/\1 \2/')
      set -- $old
      if [ "${1:-}" != "$fds" ] || [ "${2:-}" != "$shm" ]; then m="*"; fi
    fi
    body="$body"$'\n'"${m}   $line"
  done <<<"$rows"

  sum="$shm_used|$panes|$wpswins|$tot_fds|$tot_shm"
  m=" "
  [ -n "$prev_sum" ] && [ "$sum" != "$prev_sum" ] && m="*"
  printf '%s%s shm=%sG/%sG renderers=%s panes=%s wpswins=%s fds=%s shmfiles=%s\n' \
    "$m" "$(date +%H:%M:%S)" "$shm_used" "$shm_size" "$nrender" "$panes" "$wpswins" "$tot_fds" "$tot_shm"
  if [ "${panes:-0}" -gt 0 ]; then
    # 把面板窗口的标题/几何打出来，顺便验证"文小舟"这个标题判断是否可靠
    xwininfo -root -children 2>/dev/null | grep "文小舟" | sed 's/^ */    win /' | cut -c1-120
  fi
  printf '%s\n' "$body"

  prev="$prev"$'\n'"$body"
  prev_sum="$sum"
  sleep "$interval"
done
