# Tiles the given frame numbers of a take into one image, 3 across
dir=$1; out=$2; shift 2
args=(); i=0; f=""
for n in "$@"; do args+=(-i "$dir/$(printf %05d $n).jpg"); f+="[$i]scale=960:-1[v$i];"; i=$((i+1)); done
while [ $((i % 3)) -ne 0 ]; do args+=(-f lavfi -i color=white:s=960x540:d=1); f+="[$i]null[v$i];"; i=$((i+1)); done
layout=""; for ((k=0;k<i;k++)); do layout+="[v$k]"; done
ffmpeg -v error -y "${args[@]}" -filter_complex "${f}${layout}xstack=inputs=$i:grid=3x$((i/3))" -frames:v 1 "$out"
