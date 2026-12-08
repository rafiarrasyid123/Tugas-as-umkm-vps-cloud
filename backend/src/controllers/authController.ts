import { type Request, type Response } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import pool from "../config/db.ts";
import cloudinary, { isCloudinaryConfigured } from "../config/cloudinary.ts";
import "dotenv/config";

const JWT_SECRET = process.env.JWT_SECRET || "supersecret_servercloud_jwt_token_key_2026";

export const register = async (req: Request, res: Response): Promise<any> => {
  try {
    const { full_name, email, password, role, phone } = req.body;

    const existingUser = await pool.query("SELECT id FROM users WHERE email = $1", [email]);
    if (existingUser.rows.length > 0) {
      return res.status(409).json({
        success: false,
        message: "Email sudah terdaftar. Silakan gunakan email lain atau login.",
      });
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);
    // Pendaftaran publik selalu otomatis mendapatkan role client untuk keamanan sistem
    const userRole = "client";

    const result = await pool.query(
      `INSERT INTO users (full_name, email, password, role, phone)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, full_name, email, role, phone, created_at`,
      [full_name, email, hashedPassword, userRole, phone || null]
    );

    const newUser = result.rows[0];

    const token = jwt.sign(
      {
        id: newUser.id,
        email: newUser.email,
        role: newUser.role,
        full_name: newUser.full_name,
      },
      JWT_SECRET,
      { expiresIn: "24h" }
    );

    return res.status(201).json({
      success: true,
      message: "Registrasi pengguna berhasil",
      data: {
        user: newUser,
        token,
      },
    });
  } catch (error: any) {
    console.error("REGISTER ERROR:", error);
    return res.status(500).json({
      success: false,
      message: "Gagal memproses registrasi pengguna",
      error: error.message,
    });
  }
};

export const login = async (req: Request, res: Response): Promise<any> => {
  try {
    const { email, password } = req.body;

    const result = await pool.query(
      "SELECT id, full_name, email, password, role, phone, avatar_url, created_at FROM users WHERE email = $1",
      [email]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({
        success: false,
        message: "Kombinasi email atau password salah",
      });
    }

    const user = result.rows[0];
    const isPasswordValid = await bcrypt.compare(password, user.password);

    if (!isPasswordValid) {
      return res.status(401).json({
        success: false,
        message: "Kombinasi email atau password salah",
      });
    }

    const token = jwt.sign(
      {
        id: user.id,
        email: user.email,
        role: user.role,
        full_name: user.full_name,
      },
      JWT_SECRET,
      { expiresIn: "24h" }
    );

    const { password: _pw, ...userData } = user;

    return res.status(200).json({
      success: true,
      message: "Login berhasil",
      data: {
        user: userData,
        token,
      },
    });
  } catch (error: any) {
    console.error("LOGIN ERROR:", error);
    return res.status(500).json({
      success: false,
      message: "Gagal memproses login",
      error: error.message,
    });
  }
};

export const getProfile = async (req: Request, res: Response): Promise<any> => {
  try {
    const userId = req.user?.id;

    const result = await pool.query(
      "SELECT id, full_name, email, role, phone, avatar_url, created_at FROM users WHERE id = $1",
      [userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: "Pengguna tidak ditemukan",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Profil pengguna berhasil diambil",
      data: result.rows[0],
    });
  } catch (error: any) {
    console.error("GET PROFILE ERROR:", error);
    return res.status(500).json({
      success: false,
      message: "Gagal mengambil data profil",
      error: error.message,
    });
  }
};

export const updateProfile = async (req: Request, res: Response): Promise<any> => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ success: false, message: "Akses tidak diizinkan. Silakan login terlebih dahulu." });
    }

    const { full_name, phone } = req.body;
    let avatarUrl: string | undefined = undefined;

    if (req.file) {
      if (!isCloudinaryConfigured) {
        return res.status(500).json({
          success: false,
          message: "Konfigurasi Cloudinary belum tersedia di server",
        });
      }
      try {
        const b64 = Buffer.from(req.file.buffer).toString("base64");
        const mimeType = req.file.mimetype === "application/octet-stream" ? "image/jpeg" : req.file.mimetype;
        const dataURI = `data:${mimeType};base64,${b64}`;
        const uploadResult = await cloudinary.uploader.upload(dataURI, {
          folder: "servercloud-avatars",
          resource_type: "image",
        });
        avatarUrl = uploadResult.secure_url;
      } catch (uploadErr: any) {
        console.error("Cloudinary upload failed:", uploadErr.message);
        return res.status(500).json({
          success: false,
          message: "Gagal mengunggah foto profil ke Cloudinary",
          error: uploadErr.message,
        });
      }
    }

    const fields: string[] = [];
    const values: any[] = [];
    let idx = 1;

    if (full_name) {
      fields.push(`full_name = $${idx++}`);
      values.push(full_name);
    }
    if (phone !== undefined) {
      fields.push(`phone = $${idx++}`);
      values.push(phone);
    }
    if (avatarUrl) {
      fields.push(`avatar_url = $${idx++}`);
      values.push(avatarUrl);
    }

    if (fields.length === 0) {
      const current = await pool.query(
        "SELECT id, full_name, email, role, phone, avatar_url, created_at FROM users WHERE id = $1",
        [userId]
      );
      return res.status(200).json({
        success: true,
        message: "Tidak ada data yang diubah",
        data: current.rows[0],
      });
    }

    values.push(userId);
    const queryText = `UPDATE users SET ${fields.join(", ")} WHERE id = $${idx} RETURNING id, full_name, email, role, phone, avatar_url, created_at`;
    const result = await pool.query(queryText, values);

    return res.status(200).json({
      success: true,
      message: "Profil pengguna berhasil diperbarui",
      data: result.rows[0],
    });
  } catch (error: any) {
    console.error("UPDATE PROFILE ERROR:", error);
    return res.status(500).json({
      success: false,
      message: "Gagal memperbarui profil pengguna",
      error: error.message,
    });
  }
};
