/*
 * MoldGuard PoC — 결로·곰팡이 대응 3단계 알림 아두이노 스케치 (듀얼 서보 버전)
 *
 * [현재 하드웨어 구성 (Arduino UNO R4 WiFi + DHT11 기준)]
 * - 온습도 센서 (DHT11)        : D2  (VCC -> 5V, GND -> GND, DATA -> D2)
 * - 결로용 서보모터 (와이퍼)   : D9  (신호 -> D9, 빨강 -> 5V, 갈색/검정 -> GND)
 * - 곰팡이용 서보모터 (브러시) : D10 (신호 -> D10, 빨강 -> 5V, 갈색/검정 -> GND)
 * - 허스키렌즈 전원(추후 연결) : D7  (MOSFET 게이트 핀, HIGH = ON)
 *
 * [중요 주의]
 * 1) Arduino IDE에서 업로드 후에는 반드시 Serial Monitor 탭(×)을 닫고 웹앱에서 USB 연결하세요.
 * 2) 저렴한 SG90 서보가 0°/180° 끝단에서 끼여 떨리는 것을 막기 위해 기본 스윕 각도를 10°~170°로 크게 잡았습니다.
 *    만약 더 끝까지 원하면 아래 SERVO_MIN_DEG / SERVO_MAX_DEG 값을 0 / 180 으로 바꾸면 됩니다.
 * 3) 서보 2개를 5V에 같이 물렸을 때 보드가 재부팅되면 외부 5V 전원을 따로 연결하고 GND만 공통 연결하세요.
 *
 * [웹앱 통신 규약]
 * - Baud Rate: 115200, 줄바꿈('\n') 구분
 * - 웹앱 -> 아두이노: CMD:MODE_AUTO / CMD:MODE_MANUAL / CMD:CLEAN_MOLD / CMD:CLEAN_COND / CMD:RESCAN / CMD:RESET_EP
 */

#include <Arduino.h>
#include <Servo.h>
#include <DHT.h>
// #include "HUSKYLENS.h" // 허스키렌즈 학습·연결 후 주석 해제

#define DHTPIN         2
#define DHTTYPE        DHT11
#define SERVO_COND_PIN 9   // 결로용 서보모터 (와이퍼)
#define SERVO_MOLD_PIN 10  // 곰팡이용 서보모터 (브러시)
#define HUSKY_PWR_PIN  7   // 추후 허스키렌즈 MOSFET 전원 제어 핀

// 서보 움직임 범위·속도 (크고 시원하게 움직이도록 설정)
const int SERVO_HOME_DEG = 10;   // 대기 위치 (한쪽 끝에 주차 -> 출발 시 크게 회전)
const int SERVO_MIN_DEG  = 10;   // 최소 각도 (완전 끝단을 원하면 0)
const int SERVO_MAX_DEG  = 170;  // 최대 각도 (완전 끝단을 원하면 180)
const int STEP_DEG       = 5;    // 부드럽고 힘 있게 움직이는 단계 각도
const int STEP_DELAY_MS  = 15;   // 각도 이동 간격 (값이 클수록 천천히 움직임)
const int EDGE_PAUSE_MS  = 250;  // 끝단에서 잠깐 멈추는 시간
const int COND_LOOPS     = 3;    // 결로 와이퍼 왕복 횟수
const int MOLD_LOOPS     = 4;    // 곰팡이 브러시 왕복 횟수

// 온습도 임계값 (히스테리시스 적용)
const float RH_ENTER = 65.0;              // 1단계 진입 상대습도 (%)
const float RH_EXIT  = 58.0;              // 대기 복귀 상대습도 (%)
const unsigned long SUSTAIN_MS = 5000;    // 시연용 연속 유지 시간 (5초)
const unsigned long SEND_INTERVAL_MS = 1000;

DHT dht(DHTPIN, DHTTYPE);
Servo condServo;  // D9: 결로용
Servo moldServo;  // D10: 곰팡이용

// 상태 변수
bool autoMode = true;
int episode = 0;
int stage = 0; // 0: IDLE, 1: WATCH, 2: CLEANING, 3: POST_CARE
bool camOn = false;
String detectType = "NONE"; // NONE | MOLD | CONDENSATION
String servoState = "IDLE"; // IDLE | CLEANING | DONE
bool careWarning = false;

float tempC = 23.0;
float humPct = 52.0;

unsigned long highHumStart = 0;
unsigned long lastSend = 0;
String rxBuffer = "";

// 허스키렌즈 감지 결과 스텁 (추후 I2C/UART 연결 시 교체)
String pollHuskyLens() {
  // ID 1 = MOLD, ID 2 = CONDENSATION 로 학습 권장
  return "NONE";
}

void setCameraPower(bool on) {
  camOn = on;
  digitalWrite(HUSKY_PWR_PIN, on ? HIGH : LOW);
}

// 지정한 서보를 천천히 큰 각도로 왕복시키는 함수
void sweepServo(Servo &servo, int fromDeg, int toDeg) {
  if (fromDeg <= toDeg) {
    for (int pos = fromDeg; pos <= toDeg; pos += STEP_DEG) {
      servo.write(pos);
      delay(STEP_DELAY_MS);
    }
  } else {
    for (int pos = fromDeg; pos >= toDeg; pos -= STEP_DEG) {
      servo.write(pos);
      delay(STEP_DELAY_MS);
    }
  }
  servo.write(toDeg);
  delay(EDGE_PAUSE_MS);
}

void runServoClean(String target) {
  detectType = target;
  servoState = "CLEANING";
  stage = 2;
  emitStatus();

  if (target == "CONDENSATION") {
    // D9 결로용 와이퍼 작동 (D10 곰팡이용은 대기 유지)
    for (int i = 0; i < COND_LOOPS; i++) {
      sweepServo(condServo, SERVO_MIN_DEG, SERVO_MAX_DEG);
      sweepServo(condServo, SERVO_MAX_DEG, SERVO_MIN_DEG);
    }
    condServo.write(SERVO_HOME_DEG);
  } else {
    // D10 곰팡이용 브러시 작동 (D9 결로용은 대기 유지)
    for (int i = 0; i < MOLD_LOOPS; i++) {
      sweepServo(moldServo, SERVO_MIN_DEG, SERVO_MAX_DEG);
      sweepServo(moldServo, SERVO_MAX_DEG, SERVO_MIN_DEG);
    }
    moldServo.write(SERVO_HOME_DEG);
  }

  servoState = "DONE";
  stage = 3;
  careWarning = true;
  emitStatus();
}

void resetEpisode() {
  stage = 0;
  detectType = "NONE";
  servoState = "IDLE";
  careWarning = false;
  highHumStart = 0;
  setCameraPower(false);
  condServo.write(SERVO_HOME_DEG);
  moldServo.write(SERVO_HOME_DEG);
  emitStatus();
}

void emitStatus() {
  Serial.print("{\"ep\":");
  Serial.print(episode);
  Serial.print(",\"stage\":");
  Serial.print(stage);
  Serial.print(",\"t\":");
  Serial.print(tempC, 1);
  Serial.print(",\"h\":");
  Serial.print(humPct, 0);
  Serial.print(",\"cam\":\"");
  Serial.print(camOn ? "ON" : "OFF");
  Serial.print("\",\"detect\":\"");
  Serial.print(detectType);
  Serial.print("\",\"servo\":\"");
  Serial.print(servoState);
  if (careWarning) {
    Serial.print("\",\"careWarning\":true");
    Serial.println("}");
  } else {
    Serial.println("\"}");
  }
}

void handleCommand(String cmd) {
  cmd.trim();
  if (cmd == "CMD:MODE_AUTO") {
    autoMode = true;
  } else if (cmd == "CMD:MODE_MANUAL") {
    autoMode = false;
  } else if (cmd == "CMD:CLEAN_COND") {
    if (stage == 0 || stage == 3) episode++;
    setCameraPower(true);
    runServoClean("CONDENSATION");
  } else if (cmd == "CMD:CLEAN_MOLD") {
    if (stage == 0 || stage == 3) episode++;
    setCameraPower(true);
    runServoClean("MOLD");
  } else if (cmd == "CMD:RESCAN") {
    setCameraPower(true);
    String res = pollHuskyLens();
    if (res != "NONE") {
      runServoClean(res);
    } else {
      emitStatus();
    }
  } else if (cmd == "CMD:RESET_EP") {
    resetEpisode();
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(HUSKY_PWR_PIN, OUTPUT);
  setCameraPower(false);

  dht.begin();

  // 두 서보 모두 각각 연결하고 대기 위치(10°)로 정렬
  condServo.attach(SERVO_COND_PIN);
  moldServo.attach(SERVO_MOLD_PIN);
  condServo.write(SERVO_HOME_DEG);
  moldServo.write(SERVO_HOME_DEG);

  delay(500);
  emitStatus();
}

void loop() {
  // 1) 웹앱 -> 아두이노 명령 수신
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n') {
      handleCommand(rxBuffer);
      rxBuffer = "";
    } else if (c != '\r') {
      rxBuffer += c;
    }
  }

  // 2) 주기적 센서 계측 및 상태머신
  unsigned long now = millis();
  if (now - lastSend >= SEND_INTERVAL_MS) {
    lastSend = now;

    float newT = dht.readTemperature();
    float newH = dht.readHumidity();
    if (!isnan(newT) && !isnan(newH)) {
      tempC = newT;
      humPct = newH;
    }

    if (autoMode) {
      if (stage == 0) {
        if (humPct >= RH_ENTER) {
          if (highHumStart == 0) highHumStart = now;
          if (now - highHumStart >= SUSTAIN_MS) {
            episode++;
            stage = 1;
            setCameraPower(true);
          }
        } else {
          highHumStart = 0;
        }
      } else if (stage == 1) {
        if (humPct <= RH_EXIT) {
          resetEpisode();
        } else {
          String found = pollHuskyLens();
          if (found == "MOLD" || found == "CONDENSATION") {
            runServoClean(found);
          }
        }
      }
    }

    emitStatus();
  }
}
