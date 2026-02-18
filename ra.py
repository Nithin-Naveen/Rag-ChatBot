import PyPDF2
import faiss
import torch
import numpy as np
from sentence_transformers import SentenceTransformer
from transformers import pipeline

# -----------------------------
# CONFIG
# -----------------------------
PDF_PATH = r"C:\Users\naveenkumar\OneDrive\Desktop\ai.pdf"
SIMILARITY_THRESHOLD = 0.45

# -----------------------------
# LOAD PDF
# -----------------------------
def load_pdf_text(pdf_path):
    text = ""
    with open(pdf_path, "rb") as f:
        reader = PyPDF2.PdfReader(f)
        for page in reader.pages:
            text += page.extract_text() + "\n"
    return text

# -----------------------------
# SPLIT TEXT
# -----------------------------
def split_text(text, chunk_size=500):
    words = text.split()
    chunks = []
    for i in range(0, len(words), chunk_size):
        chunks.append(" ".join(words[i:i+chunk_size]))
    return chunks

# -----------------------------
# MAIN
# -----------------------------
print("📄 Loading PDF...")
pdf_text = load_pdf_text(PDF_PATH)
chunks = split_text(pdf_text)

print(f"✅ Total Chunks: {len(chunks)}")

# -----------------------------
# EMBEDDINGS
# -----------------------------
embedder = SentenceTransformer("all-MiniLM-L6-v2")
chunk_embeddings = embedder.encode(chunks)

# -----------------------------
# FAISS INDEX
# -----------------------------
dimension = chunk_embeddings.shape[1]
index = faiss.IndexFlatL2(dimension)
index.add(np.array(chunk_embeddings))

# -----------------------------
# LOCAL QA MODEL
# -----------------------------
qa_pipeline = pipeline(
    "text-generation",
    model="google/flan-t5-base",
    device=0 if torch.cuda.is_available() else -1
)

# -----------------------------
# QUERY LOOP
# -----------------------------
print("\n🤖 PDF Q&A Bot (type 'exit' to quit)\n")

while True:
    query = input("You: ")
    if query.lower() == "exit":
        break

    query_embedding = embedder.encode([query])
    distances, indices = index.search(np.array(query_embedding), k=1)

    similarity = distances[0][0]

    if similarity > SIMILARITY_THRESHOLD:
        print("Bot: ❌ Content not found\n")
        continue

    context = chunks[indices[0][0]]

    prompt = f"""
    Answer ONLY from the context below.
    If answer is not present, say "Content not found".

    Context:
    {context}

    Question:
    {query}
    """

    response = qa_pipeline(prompt, max_length=200)[0]["generated_text"]
    print(f"Bot: {response}\n")
