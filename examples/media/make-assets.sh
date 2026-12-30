#!/bin/bash
# Makes what is in `assets`, all of it from ffmpeg's own generators. It needs ffmpeg, and is run
# again only to change something: the files are in git.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p assets
rm -f assets/*

run() { ffmpeg -hide_banner -loglevel error -y "$@"; }

# One plucked note as an expression: its frequency, when it starts, and how long it rings.
note() {
  echo "+(1-exp(-60*max(0,t-$2)))*exp(-max(0,t-$2)/$3)*(sin(2*PI*$1*t)+0.25*sin(4*PI*$1*t))"
}

# notes <seconds between them> <ring> <frequency>...
notes() {
  local step=$1 ring=$2 at=0 all=0
  shift 2
  for frequency in "$@"; do
    all+=$(note "$frequency" "$at" "$ring")
    at=0$(echo "$at + $step" | bc)
  done
  echo "$all"
}

# sound <file> <seconds> <expression>
sound() {
  run -f lavfi -i "aevalsrc='0.25*($3)':s=44100:d=$2" \
    -af "afade=t=out:st=0$(echo "$2 - 0.1" | bc):d=0.1" "assets/$1"
}

sound tap.wav 0.15 "$(notes 0.02 0.03 1400 900)"
sound done.mp3 0.7 "$(notes 0.12 0.18 523.25 783.99)"
sound message.m4a 0.9 "$(notes 0.1 0.2 659.25 880 1318.5)"

# song <file> <seconds> <seconds between notes> <hue of the artwork> <frequency>...
song() {
  local file=$1 length=$2 step=$3 hue=$4
  shift 4
  run -f lavfi -i "aevalsrc='0.12*($(notes "$step" 1.6 "$@"))':s=44100:d=$length" \
    -af "aecho=0.8:0.7:90|230:0.3|0.2,afade=t=out:st=$((length - 4)):d=4,aformat=channel_layouts=stereo" \
    -b:a 128k "assets/$file"
  run -f lavfi -i "gradients=s=480x480:c0=0x1b2a49:c1=0xe07a5f:c2=0xf2cc8f:nb_colors=3:seed=$length:type=spiral,hue=h=$hue" \
    -frames:v 1 -q:v 4 "assets/${file%.*}.jpg"
}

C="130.81 261.63 329.63 392 523.25 392 329.63 261.63"
Am="110 220 261.63 329.63 440 329.63 261.63 220"
F="87.31 220 261.63 349.23 440 349.23 261.63 220"
G="98 196 246.94 293.66 392 293.66 246.94 196"
Dm="73.42 220 293.66 349.23 440 349.23 293.66 220"
Em="82.41 196 246.94 329.63 392 329.63 246.94 196"

song harbour.m4a 22 0.3 0 $C $G $Am $F $C $F $G $C
song lanterns.mp3 18 0.25 120 $Am $F $C $G $Am $Dm $Em $Am
song slow-rain.m4a 25 0.45 220 $Dm $F $C $G $Dm $F $Am

# video <name> <seconds> <frequency of its tone> <generator>
video() {
  run -f lavfi -i "$4" -f lavfi -i "aevalsrc='0.06*(sin(2*PI*$3*t)+sin(3*PI*$3*t))*(0.6+0.4*sin(PI*t))':s=44100" -t "$2" \
    -vf "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p" \
    -colorspace bt709 -color_primaries bt709 -color_trc bt709 \
    -c:v libx264 -preset veryslow -crf 27 -maxrate 500k -bufsize 1000k -r 30 -g 60 \
    -c:a aac -b:a 64k -movflags +faststart "assets/$1.mp4"
  # The frame it starts on, so that nothing jumps as the video takes over.
  run -i "assets/$1.mp4" -frames:v 1 -vf "scale=iw/2:-1" -q:v 5 "assets/$1.jpg"
}

video dusk 8 110 "gradients=s=1280x720:r=30:c0=0x0b132b:c1=0x5bc0be:c2=0xf25f5c:c3=0xffe066:nb_colors=4:seed=7:speed=0.02"
video fractal 10 147 "mandelbrot=s=1280x720:r=30:end_scale=0.02:end_pts=300:maxiter=400"
video colony 6 165 "life=s=160x90:r=10:ratio=0.18:seed=4:mold=12:life_color=0xf2cc8f:death_color=0x81b29a:mold_color=0x1b2a49,scale=1280:720:flags=neighbor"
video clock 8 196 "testsrc2=s=1280x720:r=30"
video clock-blue 7 220 "testsrc2=s=1280x720:r=30,hue=h=140:s=0.7"
video spiral 9 131 "gradients=s=1280x720:r=30:c0=0x3d405b:c1=0xe07a5f:c2=0xf4f1de:nb_colors=3:seed=11:type=spiral:speed=0.015"
video tall 8 175 "gradients=s=720x1280:r=30:c0=0x2b2d42:c1=0xef476f:c2=0xffd166:c3=0x06d6a0:nb_colors=4:seed=21:type=circular:speed=0.02"
