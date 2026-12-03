# 원격 접속과 모니터링

봇을 돌리는 PC에 밖에서 접속하고 상태를 지켜보기 위한 안내서입니다. 봇 코드와는 별개로, PC에 따로 설치하는 프로그램들입니다.

| 도구 | 하는 일 | 필수인가 |
|---|---|---|
| **Tailscale** | 내 기기끼리만 통하는 사설망. 아래 도구들을 인터넷에 노출하지 않고 쓰게 해 줌 | 먼저 설치 |
| **SSH** | 터미널로 접속해서 봇을 켜고 끄고 로그를 봄 | 권장 |
| **RustDesk** | 화면을 보면서 원격 조작 | 선택 |
| **Beszel** | CPU·메모리·디스크·네트워크 사용량을 기록하고 그래프로 보여줌 | 선택 |

> **이 안내서의 명령에 대해.** Tailscale의 Linux 명령과 Beszel의 설치 방법은 각 공식 문서에서 확인하고 적었습니다. Windows용 Tailscale·OpenSSH·RustDesk 명령은 확인 없이 일반적으로 알려진 방법을 적었습니다. 이 안내서의 절차는 실제 PC에서 따라 해 보며 검증한 것이 아닙니다. 버전에 따라 달라질 수 있으니, 안 되면 각 절에 걸어 둔 공식 문서를 확인하세요.

## 먼저 읽어 주세요: 보안

원격 접속 프로그램은 **내 PC로 들어오는 문을 새로 만드는 것**입니다. 계정이 탈취된 적이 있다면 특히 아래를 지키세요.

1. **PC 전체 검사를 먼저 하세요.** 악성코드가 있는 PC에 원격 접속을 열면 공격자에게 문을 열어 주는 것과 같습니다.
2. **공유기에서 포트를 열지 마세요(포트 포워딩 금지).** SSH(22), RustDesk, Beszel(8090) 어느 것도 인터넷에 직접 노출하지 않습니다. 전부 Tailscale 안에서만 씁니다.
3. **Tailscale 계정에 2단계 인증을 켜세요.** Tailscale에 로그인하는 계정(Google, GitHub 등)이 뚫리면 사설망 전체가 뚫립니다.
4. **SSH는 비밀번호 로그인을 끄고 키만 쓰세요.**
5. **RustDesk에는 길고 고유한 고정 비밀번호를 쓰고**, 쓰지 않을 때는 꺼 두세요.
6. 봇의 `.env`(봇 토큰)는 이 안내서의 어떤 도구로도 공유하거나 화면에 띄워 두지 마세요.

---

## 1. Tailscale (사설망)

설치한 기기마다 `100.x.y.z` 형태의 고정 주소가 생기고, 같은 계정의 기기끼리만 서로 접속할 수 있습니다. 서버 PC와, 접속할 기기(노트북, 휴대폰) **양쪽 모두**에 설치합니다.

<details>
<summary><b>Ubuntu</b></summary>

```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up          # 출력된 주소를 브라우저로 열어 로그인
tailscale ip               # 이 PC의 Tailscale 주소 확인
tailscale status           # 연결된 기기 목록
```

</details>

<details>
<summary><b>Windows</b></summary>

```powershell
winget install Tailscale.Tailscale
```

또는 [tailscale.com/download](https://tailscale.com/download)에서 설치 파일을 받습니다. 설치 후 작업 표시줄의 Tailscale 아이콘에서 로그인하고, 아이콘을 눌러 이 PC의 주소(`100.x.y.z`)를 확인합니다.

</details>

휴대폰은 앱 스토어에서 Tailscale 앱을 설치하고 같은 계정으로 로그인합니다.

서버로 쓰는 PC는 Tailscale 관리 화면(Machines)에서 **키 만료를 끄는 것**을 권합니다. 만료되면 다시 로그인하기 전까지 원격 접속이 끊깁니다. 대신 그 PC에 직접 접근할 방법은 따로 확보해 두세요.

공식 문서: [Linux 설치](https://tailscale.com/docs/install/linux)

---

## 2. SSH (터미널 접속)

<details>
<summary><b>Ubuntu</b></summary>

방법은 두 가지입니다. 하나만 고르면 됩니다.

**방법 A. Tailscale SSH (간단)** — 키를 따로 관리하지 않고 Tailscale 로그인으로 인증합니다.

```bash
sudo tailscale set --ssh
```

다른 기기에서:

```bash
ssh 사용자이름@100.x.y.z
```

**방법 B. 일반 OpenSSH + 키**

```bash
sudo apt install -y openssh-server
```

접속할 기기에서 키를 만들어 서버에 등록합니다.

```bash
ssh-keygen -t ed25519
ssh-copy-id 사용자이름@100.x.y.z
```

접속할 기기가 Windows이면 `ssh-copy-id`가 없습니다. PowerShell에서 둘째 줄 대신 아래 두 줄을 실행합니다 (서버의 비밀번호를 한 번 묻습니다).

```powershell
$key = Get-Content "$env:USERPROFILE\.ssh\id_ed25519.pub" -TotalCount 1
ssh 사용자이름@100.x.y.z "mkdir -p ~/.ssh && chmod 700 ~/.ssh && echo '$key' >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys"
```

키로 접속되는 것을 확인한 뒤, 서버에서 비밀번호 로그인을 끕니다. `/etc/ssh/sshd_config`에서:

```
PasswordAuthentication no
```

```bash
sudo service ssh restart
```

**방화벽: Tailscale로만 들어오게 하기**

> 아래를 하기 전에 **Tailscale 주소로 SSH 접속이 되는지 먼저 확인**하세요. 순서가 틀리면 원격으로 다시 들어갈 수 없게 됩니다.

```bash
sudo ufw allow in on tailscale0
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw enable
sudo ufw status verbose
```

`22/tcp`를 모든 곳에서 허용하는 규칙이 남아 있으면 지웁니다.

```bash
sudo ufw delete allow 22/tcp
sudo ufw reload
```

공식 문서: [ufw로 Ubuntu 서버 잠그기](https://tailscale.com/docs/how-to/secure-ubuntu-server-with-ufw)

</details>

<details>
<summary><b>Windows</b></summary>

Tailscale SSH는 Windows를 서버로 지원하지 않으므로 Windows의 OpenSSH 서버를 씁니다. **관리자 권한** PowerShell에서:

```powershell
Add-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0
Start-Service sshd
Set-Service -Name sshd -StartupType Automatic
```

다른 기기에서 `ssh 윈도우사용자이름@100.x.y.z`로 접속합니다.

키만 쓰도록 바꾸려면 `C:\ProgramData\ssh\sshd_config`에서 `PasswordAuthentication no`로 바꾸고 `Restart-Service sshd`를 실행합니다. 공개 키는 일반 사용자는 `C:\Users\이름\.ssh\authorized_keys`, 관리자 계정은 `C:\ProgramData\ssh\administrators_authorized_keys`에 넣습니다.

Windows 방화벽에서 SSH 규칙의 범위를 Tailscale 대역(`100.64.0.0/10`)으로 제한하세요. 관리자 PowerShell:

```powershell
Set-NetFirewallRule -Name "OpenSSH-Server-In-TCP" -RemoteAddress 100.64.0.0/10
```

공식 문서: [Windows용 OpenSSH](https://learn.microsoft.com/windows-server/administration/openssh/openssh_install_firstuse)

</details>

---

## 봇이 다른 기기에 접속하게 하기 (`REMOTE=on`)

봇의 "다른 기기 관리하기" 기능을 쓰려면, **봇이 돌아가는 PC**에서 **관리할 기기**로 비밀번호 없이 ssh 접속이 되어야 합니다. 아래는 두 기기 모두 우분투 데스크탑일 때의 순서입니다.

### 관리할 기기에서 (한 번)

```bash
sudo apt update
sudo apt install -y openssh-server
sudo systemctl enable --now ssh
```

Tailscale도 설치해 로그인해 두고, 그 기기의 Tailscale 주소(`100.x.x.x`)를 확인합니다 (`tailscale ip -4`). 공유기에서 22번 포트를 밖으로 열지 마세요.

### 봇이 돌아가는 PC에서 (기기마다 한 번)

봇을 실행하는 사용자 계정으로 진행합니다.

```bash
# 1. 키가 없으면 만들기 (암호는 비워 둠. 봇은 암호를 입력할 수 없습니다)
ssh-keygen -t ed25519

# 2. 관리할 기기에 내 공개 키 등록 (이때 그 기기의 비밀번호를 한 번 입력)
ssh-copy-id 사용자@100.x.x.x

# 3. 한 번 직접 접속해서 기기 확인 질문에 yes (봇은 처음 보는 기기에 접속하지 않습니다)
ssh 사용자@100.x.x.x 'hostname'
```

봇이 Windows PC에서 돌아가면 `ssh-copy-id`가 없습니다. 1번과 3번은 PowerShell에서 그대로 실행하고, 2번만 아래 두 줄로 바꿉니다.

```powershell
$key = Get-Content "$env:USERPROFILE\.ssh\id_ed25519.pub" -TotalCount 1
ssh 사용자@100.x.x.x "mkdir -p ~/.ssh && chmod 700 ~/.ssh && echo '$key' >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys"
```

3번이 비밀번호를 묻지 않고 기기 이름을 보여주면 준비가 끝난 것입니다. 디스코드에서 등록하고 확인합니다.

```
!host add 작업PC 사용자@100.x.x.x 우분투 작업용
!hosts
```

### 관리자 권한(sudo)이 필요한 일

봇은 비밀번호를 입력할 수 없어서 `sudo -n`으로 실행합니다. 프로그램 설치처럼 관리자 권한이 필요한 일을 시키려면, 관리할 기기에서 그 사용자가 비밀번호 없이 sudo를 쓸 수 있어야 합니다.

```bash
# 관리할 기기에서. 사용자 이름을 본인 것으로 바꾸세요.
echo '사용자 ALL=(ALL) NOPASSWD: /usr/bin/apt-get, /usr/bin/systemctl' | sudo tee /etc/sudoers.d/claude-bot
sudo chmod 440 /etc/sudoers.d/claude-bot
sudo visudo -c    # 문법 검사. 'parsed OK'가 나와야 합니다
```

**이 설정의 위험을 알고 하세요.** `apt-get`과 `systemctl`을 비밀번호 없이 쓸 수 있다는 것은 사실상 그 기기의 관리자 권한을 주는 것입니다. 봇에서 명령마다 승인을 받기는 하지만, 그 기기에 다른 경로로 들어온 사람도 같은 권한을 쓰게 됩니다. 꼭 필요한 명령만 적고, 필요 없어지면 `/etc/sudoers.d/claude-bot` 파일을 지우세요. 이 설정을 하지 않으면 봇은 관리자 권한이 필요한 일에서 "비밀번호가 필요해 실패했다"고 보고하고 멈춥니다.

### 더 안전하게: 봇 전용 계정

관리할 기기에 봇만 쓰는 계정을 따로 만들면, 봇이 뚫려도 내 개인 파일에는 닿지 못합니다.

```bash
# 관리할 기기에서
sudo adduser --disabled-password --gecos "" claudebot
```

그다음 봇이 돌아가는 PC의 공개 키(`~/.ssh/id_ed25519.pub`의 내용)를 그 기기의 `/home/claudebot/.ssh/authorized_keys`에 넣고, `!host add 작업PC claudebot@100.x.x.x`로 등록합니다. 위의 sudoers 줄도 `claudebot`으로 적습니다.

봇이 돌아가는 PC에서도 같은 방식으로 봇 전용 계정을 만들어 그 계정으로 봇을 실행할 수 있습니다. 이때는 그 계정에서 Claude Code 로그인과 `ssh-keygen`을 다시 해야 합니다.

### 접속이 안 될 때

| `!hosts`에 나오는 말 | 원인과 해결 |
|---|---|
| `Permission denied (publickey,password)` | 키가 등록되지 않음. 위 2번(`ssh-copy-id`)을 다시 하세요. |
| `Host key verification failed` | 한 번도 직접 접속한 적이 없음. 위 3번을 하세요. |
| `Connection timed out` | 기기가 꺼져 있거나 Tailscale이 끊김. 그 기기에서 `tailscale status`를 확인하세요. |
| `Connection refused` | ssh 서버가 꺼져 있음. 그 기기에서 `sudo systemctl enable --now ssh` |

## 3. RustDesk (화면 원격 조작)

<details>
<summary><b>Windows</b></summary>

```powershell
winget install RustDesk.RustDesk
```

또는 [rustdesk.com](https://rustdesk.com)에서 설치 파일을 받습니다.

</details>

<details>
<summary><b>Ubuntu</b></summary>

[RustDesk 릴리스 페이지](https://github.com/rustdesk/rustdesk/releases)에서 `.deb` 파일을 받아 설치합니다.

```bash
sudo apt install -y ./rustdesk-버전-x86_64.deb
```

로그인 화면부터 조작하려면 Wayland 대신 Xorg 세션을 쓰는 편이 안정적입니다.

</details>

**Tailscale 안에서만 쓰기 (권장 설정)**

1. 서버 PC의 RustDesk에서 **설정 → 보안**으로 가서 **직접 IP 접속 허용**을 켭니다.
2. **고정 비밀번호**를 길고 고유하게 설정합니다.
3. 접속할 기기의 RustDesk에서 ID 칸에 서버의 Tailscale 주소(`100.x.y.z`)를 넣어 접속합니다.

이렇게 하면 RustDesk의 공개 중계 서버를 거치지 않고 Tailscale 사설망 안에서 직접 연결됩니다.

---

## 4. Beszel (자원 모니터링)

**허브**(기록을 모아 웹 화면으로 보여줌)와 **에이전트**(각 PC에서 수치를 수집)로 나뉩니다. 서버 PC 한 대만 볼 거라면 둘 다 그 PC에 설치하면 됩니다.

### 허브 설치 (Docker)

Docker가 필요합니다. Windows는 Docker Desktop, Ubuntu는 Docker Engine을 먼저 설치하세요.

```bash
mkdir beszel && cd beszel
```

`docker-compose.yml`:

```yaml
services:
  beszel:
    image: henrygd/beszel:latest
    container_name: beszel
    restart: unless-stopped
    environment:
      APP_URL: http://100.x.y.z:8090   # 이 PC의 Tailscale 주소
    ports:
      - 8090:8090
    volumes:
      - ./beszel_data:/beszel_data
```

```bash
docker compose up -d
```

브라우저에서 `http://100.x.y.z:8090`을 열고 관리자 계정을 만듭니다. **8090 포트는 공유기에서 열지 마세요.** Tailscale 주소로만 접속합니다.

### 에이전트 설치

허브 화면 오른쪽 위의 **Add System**을 누르면 그 시스템용 **KEY**와 **TOKEN**, 그리고 복사해서 쓸 수 있는 설치 명령이 나옵니다. 그 대화상자의 명령을 그대로 쓰는 것이 가장 정확합니다.

<details>
<summary><b>Ubuntu</b></summary>

대화상자의 **Binary** 명령을 복사해 실행합니다. 형태는 이렇습니다.

```bash
curl -sL https://get.beszel.dev -o /tmp/install-agent.sh && chmod +x /tmp/install-agent.sh && /tmp/install-agent.sh -k "<공개 키>" -p 45876 -t "<토큰>" -url "http://100.x.y.z:8090"
```

스크립트가 실행 파일을 받고, 전용 사용자와 서비스를 만듭니다.

Docker로 하려면 대화상자의 `docker-compose.yml`을 새 폴더에 저장하고 `docker compose up -d`를 실행합니다.

</details>

<details>
<summary><b>Windows</b></summary>

PowerShell에서 실행합니다. 서비스 등록에 쓰는 NSSM까지 함께 설치됩니다.

```powershell
& iwr -useb https://get.beszel.dev -OutFile "$env:TEMP\install-agent.ps1"; & Powershell -ExecutionPolicy Bypass -File "$env:TEMP\install-agent.ps1" -Key "<공개 키>" -Port 45876 -Url "http://100.x.y.z:8090" -Token "<토큰>"
```

로그는 `C:\ProgramData\beszel-agent\logs`에 쌓입니다.

</details>

**Add System** 대화상자에서 호스트 주소에 그 PC의 Tailscale 주소를 넣고 추가합니다. 상태가 초록색이 되면 연결된 것입니다.

에이전트 포트(45876)도 Tailscale 안에서만 열려 있어야 합니다. Ubuntu에서 위의 ufw 설정을 했다면 이미 그렇게 됩니다.

공식 문서: [시작하기](https://beszel.dev/guide/getting-started), [에이전트 설치](https://beszel.dev/guide/agent-installation)

### 봇과 연결하기

봇의 `.env`에 허브 주소를 넣으면 `!system` 명령의 끝에 그 주소가 함께 표시됩니다.

```ini
BESZEL_URL=http://100.x.y.z:8090
```

`!system`은 Beszel 없이도 동작합니다. 그 순간의 CPU·메모리·디스크·GPU를 보여주고, Beszel은 시간에 따른 기록과 그래프, 알림을 맡습니다.

---

## 5. 봇을 부팅할 때 자동으로 켜기

원격으로 관리하려면 PC가 재시작되어도 봇이 알아서 켜져야 합니다. 예약 작업도 봇이 켜져 있어야 실행됩니다.

<details>
<summary><b>Ubuntu (systemd)</b></summary>

`~/.config/systemd/user/claude-discord-bot.service` (경로는 본인 환경에 맞게 바꾸세요):

```ini
[Unit]
Description=Claude Code Discord bot
After=network-online.target

[Service]
WorkingDirectory=%h/claude-discord-bot
ExecStart=/usr/bin/node bot.js
Restart=on-failure
RestartSec=10
# claude 실행 파일이 있는 폴더를 PATH에 넣어야 합니다
Environment=PATH=%h/.local/bin:/usr/local/bin:/usr/bin:/bin

[Install]
WantedBy=default.target
```

```bash
systemctl --user daemon-reload
systemctl --user enable --now claude-discord-bot
sudo loginctl enable-linger $USER      # 로그인하지 않아도 부팅 때 켜지게
systemctl --user status claude-discord-bot
journalctl --user -u claude-discord-bot -f   # 로그 보기
```

`which node`와 `which claude`로 실제 경로를 확인해서 `ExecStart`와 `PATH`를 맞추세요.

</details>

<details>
<summary><b>Windows (작업 스케줄러)</b></summary>

1. **작업 스케줄러 → 작업 만들기**
2. **일반**: 이름을 `claude-discord-bot`으로, "사용자가 로그온할 때만 실행" 선택
3. **트리거**: "로그온할 때"
4. **동작**: 프로그램 `node`, 인수 `bot.js`, 시작 위치에 봇 폴더 경로 (예: `C:\Users\이름\claude-discord-bot`)
5. **설정**: "작업이 실패하면 다시 시작" 체크

Claude Code의 구독 로그인은 사용자 계정에 저장되므로, 봇은 **그 사용자로 로그온한 상태에서** 실행되어야 합니다. PC를 켜면 자동으로 로그온되게 해 두거나, 원격으로 로그온해 주세요.

</details>

---

## 원격에서 봇 다루기 요약

| 하고 싶은 일 | 방법 |
|---|---|
| PC 상태를 빠르게 확인 | 디스코드에서 `!system` |
| 봇 상태 확인 | 디스코드에서 `!status`, `!usage` |
| 사용량 기록과 그래프 | 브라우저에서 Beszel (`http://100.x.y.z:8090`) |
| 봇 재시작, 로그 확인, 업데이트 | SSH로 접속 |
| 화면을 보며 조작 | RustDesk로 Tailscale 주소에 접속 |
