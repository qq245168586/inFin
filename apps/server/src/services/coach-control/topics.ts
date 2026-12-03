export function coachTopicOptions(env:NodeJS.ProcessEnv) {
  const controlTopic=env.MQTT_TOPIC_CONTROL||"infini/tv/control",sessionTopic=env.MQTT_TOPIC_SESSION||"infini/tv/session";
  for(const topic of [controlTopic,sessionTopic])if(!topic||/[\s+#\0]/.test(topic)||topic.endsWith("/"))throw new Error("Invalid coach MQTT topic prefix");
  return {controlTopic,sessionTopic};
}
