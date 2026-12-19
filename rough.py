import ollama

response = ollama.chat(
    model="qwen:7b",
    messages=[{"role": "user", "content": "Explain recursion in one sentence."}],
)
print(response["message"]["content"])