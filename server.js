const express = require('express');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const pdf = require('pdf-parse');
const { GoogleGenerativeAI } = require('@google/generative-ai');
const { ChromaClient } = require('chromadb');
const { v4: uuidv4 } = require('uuid');
require('dotenv').config();

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static('.'));

// Configuration
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const genAI = new GoogleGenerativeAI(GEMINI_API_KEY);
const embeddingModel = genAI.getGenerativeModel({ model: "embedding-001" });
const chatModel = genAI.getGenerativeModel({ model: "gemini-2.0-flash-exp" });

// Setup ChromaDB client - use local ephemeral client
const chromaClient = new ChromaClient();

let collection = null;
let chromaReady = false;

async function initChromaDB() {
    try {
        try {
            await chromaClient.deleteCollection({ name: "pdf_documents" });
        } catch (e) {
            // Collection doesn't exist yet, that's fine
        }
        collection = await chromaClient.createCollection({
            name: "pdf_documents",
            metadata: { "hnsw:space": "cosine" }
        });
        chromaReady = true;
        console.log('✅ ChromaDB collection initialized (local)');
    } catch (error) {
        console.error('❌ Error initializing ChromaDB:', error);
        // Retry once after a short delay
        setTimeout(() => {
            if (!chromaReady) {
                initChromaDB().catch(e => console.error('Retry failed:', e));
            }
        }, 2000);
    }
}

// Initialize ChromaDB immediately
initChromaDB();

// Health check endpoint
app.get('/api/health', (req, res) => {
    res.json({ 
        status: 'ok',
        chromaReady: chromaReady,
        message: chromaReady ? 'System ready' : 'Initializing ChromaDB...'
    });
});

// Configure multer for PDF uploads
const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        const uploadDir = './uploads';
        if (!fs.existsSync(uploadDir)) {
            fs.mkdirSync(uploadDir);
        }
        cb(null, uploadDir);
    },
    filename: function (req, file, cb) {
        cb(null, Date.now() + '-' + file.originalname);
    }
});

const upload = multer({ 
    storage: storage,
    fileFilter: (req, file, cb) => {
        if (file.mimetype === 'application/pdf') {
            cb(null, true);
        } else {
            cb(new Error('Only PDF files are allowed'));
        }
    },
    limits: {
        fileSize: 10 * 1024 * 1024
    }
});

// Helper functions
async function extractTextFromPDF(pdfPath) {
    const dataBuffer = fs.readFileSync(pdfPath);
    const data = await pdf(dataBuffer);
    return data.text;
}

function chunkText(text, chunkSize = 1000, overlap = 200) {
    const chunks = [];
    let i = 0;
    while (i < text.length) {
        let end = Math.min(i + chunkSize, text.length);
        if (end < text.length) {
            const nextPeriod = text.indexOf('. ', end - 100);
            const nextNewLine = text.indexOf('\n', end - 100);
            const nextSpace = text.indexOf(' ', end - 50);
            if (nextPeriod !== -1 && nextPeriod < end + 200) {
                end = nextPeriod + 1;
            } else if (nextNewLine !== -1 && nextNewLine < end + 100) {
                end = nextNewLine;
            } else if (nextSpace !== -1 && nextSpace < end + 50) {
                end = nextSpace;
            }
        }
        const chunk = text.substring(i, end).trim();
        if (chunk.length > 50) chunks.push(chunk);
        i = end - overlap;
    }
    return chunks;
}

async function generateEmbedding(text) {
    const result = await embeddingModel.embedContent(text);
    return result.embedding.values;
}

// Upload PDF endpoint
app.post('/api/upload-pdf', upload.single('pdf'), async (req, res) => {
    try {
        if (!chromaReady || !collection) {
            return res.status(503).json({ error: 'Database not ready. Please wait a moment and try again.' });
        }
        
        if (!req.file) {
            return res.status(400).json({ error: 'No PDF file uploaded' });
        }

        console.log('📄 Processing PDF:', req.file.originalname);
        
        try {
            const pdfText = await extractTextFromPDF(req.file.path);
            
            if (!pdfText || pdfText.length < 100) {
                fs.unlinkSync(req.file.path);
                return res.status(400).json({ error: 'PDF has no readable text' });
            }
            
            const chunks = chunkText(pdfText);
            console.log(`📑 Created ${chunks.length} text chunks`);
            
            for (let i = 0; i < chunks.length; i++) {
                const chunk = chunks[i];
                const embedding = await generateEmbedding(chunk);
                
                await collection.add({
                    ids: [uuidv4()],
                    embeddings: [embedding],
                    metadatas: [{
                        filename: req.file.originalname,
                        chunk_index: i,
                        total_chunks: chunks.length,
                        timestamp: new Date().toISOString()
                    }],
                    documents: [chunk]
                });
            }
            
            fs.unlinkSync(req.file.path);
            res.json({ 
                success: true, 
                message: `PDF processed successfully. Created ${chunks.length} knowledge chunks.`,
                chunks: chunks.length
            });
        } catch (fileError) {
            console.error('Error processing PDF file:', fileError);
            if (req.file && fs.existsSync(req.file.path)) {
                fs.unlinkSync(req.file.path);
            }
            res.status(500).json({ error: 'Failed to process PDF: ' + fileError.message });
        }
    } catch (error) {
        console.error('Error in upload endpoint:', error);
        if (req.file && fs.existsSync(req.file.path)) {
            fs.unlinkSync(req.file.path);
        }
        res.status(500).json({ error: 'Upload failed: ' + error.message });
    }
});

// Query endpoint with RAG
app.post('/api/query', async (req, res) => {
    try {
        if (!chromaReady || !collection) {
            return res.status(503).json({ error: 'Database not ready. Please wait a moment and try again.' });
        }
        
        const { question } = req.body;
        if (!question) return res.status(400).json({ error: 'No question provided' });
        console.log('❓ Question:', question);
        
        try {
            const questionEmbedding = await generateEmbedding(question);
            const results = await collection.query({
                queryEmbeddings: [questionEmbedding],
                nResults: 3
            });
            
            if (!results.documents[0] || results.documents[0].length === 0) {
                return res.json({ 
                    answer: "No response - The information is not available in the uploaded PDFs.", 
                    sources: [] 
                });
            }
            
            const relevanceScore = results.distances[0][0];
            const threshold = 0.7;
            
            if (relevanceScore > threshold) {
                return res.json({ 
                    answer: "No response - The information is not available in the uploaded PDFs.", 
                    sources: [] 
                });
            }
            
            const relevantChunks = results.documents[0];
            const context = relevantChunks.join('\n\n---\n\n');
            
            const prompt = `\nYou are a helpful assistant that ONLY answers questions based on the provided context.\nIf the answer cannot be found in the context, you MUST respond with exactly "No response - The information is not available in the uploaded PDFs."\n\nContext from uploaded PDFs:\n"""\n${context}\n"""\n\nQuestion: ${question}\n\nAnswer based ONLY on the context above. If the context doesn't contain the answer, say "No response - The information is not available in the uploaded PDFs."\n`;
            
            const result = await chatModel.generateContent(prompt);
            const answer = result.response.text();
            
            const sources = results.metadatas[0].map((meta, index) => ({
                filename: meta.filename,
                chunk_index: meta.chunk_index,
                relevance: results.distances[0][index]
            }));
            
            res.json({ answer, sources, relevant_chunks: relevantChunks });
        } catch (queryError) {
            console.error('Error in query processing:', queryError);
            res.status(500).json({ error: 'Query processing failed: ' + queryError.message });
        }
    } catch (error) {
        console.error('Error in query endpoint:', error);
        res.status(500).json({ error: 'Query failed: ' + error.message });
    }
});

// Get list of uploaded documents
app.get('/api/documents', async (req, res) => {
    try {
        if (!chromaReady || !collection) {
            return res.json({ documents: [] });
        }
        
        const results = await collection.get();
        const documents = [];
        const seen = new Set();
        
        if (results.metadatas) {
            results.metadatas.forEach(meta => {
                if (!seen.has(meta.filename)) {
                    seen.add(meta.filename);
                    documents.push({ 
                        filename: meta.filename, 
                        chunks: results.metadatas.filter(m => m.filename === meta.filename).length 
                    });
                }
            });
        }
        
        res.json({ documents });
    } catch (error) {
        console.error('Error getting documents:', error);
        res.json({ documents: [] });
    }
});

// Clear all documents
app.post('/api/clear', async (req, res) => {
    try {
        if (!chromaReady || !collection) {
            return res.json({ success: true, message: 'No documents to clear' });
        }
        
        await chromaClient.deleteCollection({ name: "pdf_documents" });
        collection = await chromaClient.createCollection({ 
            name: "pdf_documents", 
            metadata: { "hnsw:space": "cosine" } 
        });
        res.json({ success: true, message: 'All documents cleared' });
    } catch (error) {
        console.error('Error clearing documents:', error);
        res.status(500).json({ error: 'Failed to clear documents: ' + error.message });
    }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`🚀 Server running on port ${PORT}`);
    console.log(`📚 RAG-powered chatbot with Gemini 2.0 Flash`);
});